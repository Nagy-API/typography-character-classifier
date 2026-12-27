"""Run from the project root with: python -m unittest discover tests"""
import asyncio
import importlib.util
import io
import subprocess
import sys
import re
import unittest
from pathlib import Path

import numpy as np
from fastapi import HTTPException, UploadFile
from PIL import Image, ImageDraw
from starlette.datastructures import Headers

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app import main  # noqa: E402
from app.main import predict, preprocess_image  # noqa: E402

SAMPLES = ROOT / "sample_inputs"


def encode(image, fmt="PNG", **options):
    buffer = io.BytesIO()
    image.save(buffer, fmt, **options)
    return buffer.getvalue()


def upload(data, content_type="image/png"):
    file = UploadFile(io.BytesIO(data), filename="x", headers=Headers({"content-type": content_type}))
    return asyncio.run(predict(file))


def letter_l(size):
    """An L shape: its centre of mass is far from the centre of its bounding box."""
    image = Image.new("L", (size, size), 255)
    draw = ImageDraw.Draw(image)
    unit = size / 28
    draw.rectangle((9 * unit, 4 * unit, 12 * unit - 1, 24 * unit - 1), fill=0)
    draw.rectangle((9 * unit, 21 * unit, 20 * unit - 1, 24 * unit - 1), fill=0)
    return encode(image)


def longest_side(processed):
    rows, cols = np.where(processed.reshape(28, 28) > 0.3)
    return max(np.ptp(rows), np.ptp(cols)) + 1


class PreprocessingMatchesTrainingData(unittest.TestCase):
    def test_glyph_is_centred_by_its_mass(self):
        pixels = preprocess_image(letter_l(280)).reshape(28, 28)
        grid = np.arange(28)
        centre_x = (pixels.sum(axis=0) * grid).sum() / pixels.sum()
        centre_y = (pixels.sum(axis=1) * grid).sum() / pixels.sum()
        self.assertAlmostEqual(centre_x, 14, delta=0.6)
        self.assertAlmostEqual(centre_y, 14, delta=0.6)

    def test_small_upload_is_scaled_like_a_large_one(self):
        self.assertEqual(longest_side(preprocess_image(letter_l(28))), 20)
        self.assertEqual(longest_side(preprocess_image(letter_l(280))), 20)

    def test_question_mark_sample_is_recognised(self):
        result = upload((SAMPLES / "sample_question_mark.png").read_bytes())
        self.assertEqual(result["predicted_label"], "?")

    def test_other_samples_stay_recognised(self):
        for name in ("5", "A"):
            result = upload((SAMPLES / f"sample_{name}.png").read_bytes())
            self.assertEqual(result["predicted_label"], name)


class ModelRunsWithoutTensorFlow(unittest.TestCase):
    def test_app_does_not_load_tensorflow(self):
        # TensorFlow is far larger than the size limit of serverless hosts
        code = "import sys, app.main; sys.exit('tensorflow' in sys.modules or 'keras' in sys.modules)"
        self.assertEqual(subprocess.run([sys.executable, "-c", code], cwd=ROOT, capture_output=True).returncode, 0)

    @unittest.skipUnless(importlib.util.find_spec("tensorflow"), "TensorFlow is not installed")
    def test_probabilities_match_keras(self):
        import tensorflow as tf

        inputs = [preprocess_image(path.read_bytes()) for path in sorted(SAMPLES.glob("*.png"))]
        inputs.append(np.random.default_rng(0).random((200, 784), dtype="float32"))
        batch = np.concatenate(inputs)
        expected = tf.keras.models.load_model(main.MODEL_PATH).predict(batch, verbose=0)
        np.testing.assert_allclose(main.predict_probabilities(batch), expected, atol=1e-5)


class PageData(unittest.TestCase):
    def test_response_carries_what_the_model_read(self):
        data = (SAMPLES / "sample_A.png").read_bytes()
        expected = np.rint(preprocess_image(data)[0] * 255).astype(int).tolist()
        self.assertEqual(upload(data)["model_input"], expected)

    def test_response_carries_every_probability_in_character_order(self):
        result = upload((SAMPLES / "sample_A.png").read_bytes())
        self.assertEqual(len(result["probabilities"]), 94)
        self.assertAlmostEqual(sum(result["probabilities"]), 1, places=3)
        # The page relies on class i being the character with code 33 + i
        self.assertEqual("".join(main.classes), "".join(map(chr, range(33, 127))))
        self.assertEqual(int(np.argmax(result["probabilities"])), ord("A") - 33)


class PageFiles(unittest.TestCase):
    def test_every_file_the_page_asks_for_exists(self):
        app_dir = Path(main.__file__).parent
        page = (app_dir / "index.html").read_text(encoding="utf-8")
        styles = (app_dir / "static" / "style.css").read_text(encoding="utf-8")
        wanted = [app_dir / path for path in re.findall(r'(?:href|src)="/(static/[^"]+)"', page)]
        wanted += [app_dir / "static" / path for path in re.findall(r'url\("(fonts/[^"]+)"\)', styles)]
        script = (app_dir / "static" / "app.js").read_text(encoding="utf-8")
        wanted += [app_dir / "static" / path for path in re.findall(r'from "\./([^"]+)"', script)]
        self.assertGreater(len(wanted), 3)
        self.assertEqual([str(path) for path in wanted if not path.is_file()], [])


    def test_page_stacks_under_the_same_condition_in_styles_and_script(self):
        app_dir = Path(main.__file__).parent / "static"
        script = (app_dir / "app.js").read_text(encoding="utf-8")
        condition = re.search(r'const stacked = matchMedia\("([^"]+)"\)', script).group(1)
        self.assertIn(f"@media {condition} {{", (app_dir / "style.css").read_text(encoding="utf-8"))


class ImageFormats(unittest.TestCase):
    def setUp(self):
        self.letter_a = Image.open(SAMPLES / "sample_A.png").convert("L")

    def test_exif_rotation_from_phone_cameras_is_applied(self):
        exif = Image.Exif()
        exif[0x0112] = 6  # stored sideways, viewers turn it 90 degrees clockwise
        sideways = self.letter_a.convert("RGB").rotate(90, expand=True)
        result = upload(encode(sideways, "JPEG", exif=exif), "image/jpeg")
        self.assertEqual(result["predicted_label"], "A")

    def test_transparent_palette_png_is_read(self):
        image = Image.new("P", self.letter_a.size, 0)
        image.putpalette([0, 0, 0] * 256)  # every colour is black, index 0 is transparent
        image.paste(1, mask=self.letter_a.point(lambda p: 255 if p < 128 else 0))
        result = upload(encode(image, transparency=0))
        self.assertEqual(result["predicted_label"], "A")


class RejectedUploads(unittest.TestCase):
    def assertRejected(self, status, data):
        with self.assertRaises(HTTPException) as caught:
            upload(data)
        self.assertEqual(caught.exception.status_code, status)

    def test_truncated_image_is_a_client_error(self):
        data = (SAMPLES / "sample_A.png").read_bytes()
        self.assertRejected(400, data[: len(data) // 2])

    def test_specks_that_vanish_when_resized_are_not_a_character(self):
        image = Image.new("L", (4000, 4000), 255)
        image.putpixel((10, 10), 0)
        image.putpixel((3990, 3990), 0)
        self.assertRejected(400, encode(image))

    def test_file_over_10_mb_is_too_large(self):
        data = (SAMPLES / "sample_A.png").read_bytes()
        self.assertRejected(413, data + bytes(10 * 1024 * 1024))

    def test_small_file_with_huge_dimensions_is_too_large(self):
        image = Image.new("1", (8000, 8000), 1)
        image.paste(0, (3000, 3000, 5000, 5000))
        self.assertRejected(413, encode(image))


if __name__ == "__main__":
    unittest.main()
