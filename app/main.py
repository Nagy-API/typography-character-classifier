from fastapi import FastAPI, UploadFile, File, HTTPException
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from PIL import Image, ImageOps
import h5py
import numpy as np
import io
import json
import os
import zipfile


app = FastAPI(title="TMNIST Character Classifier")


# =========================
# Paths
# =========================
BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

MODEL_PATH = os.path.join(BASE_DIR, "models", "tmnist_ann_model.keras")
CLASSES_PATH = os.path.join(BASE_DIR, "models", "label_classes.npy")
INDEX_PATH = os.path.join(BASE_DIR, "app", "index.html")
STATIC_PATH = os.path.join(BASE_DIR, "app", "static")

app.mount("/static", StaticFiles(directory=STATIC_PATH), name="static")


# =========================
# Load model + classes once
# =========================
if not os.path.exists(MODEL_PATH):
    raise FileNotFoundError(f"Model file not found: {MODEL_PATH}")

if not os.path.exists(CLASSES_PATH):
    raise FileNotFoundError(f"Classes file not found: {CLASSES_PATH}")


def load_dense_layers(path: str) -> list:
    """
    Read the Dense layers of the saved Keras model as (kernel, bias, activation).
    The network is small enough to run with NumPy, so TensorFlow is only needed for training.
    """
    with zipfile.ZipFile(path) as archive:
        config = json.loads(archive.read("config.json"))["config"]
        weights = io.BytesIO(archive.read("model.weights.h5"))

    layers = []
    with h5py.File(weights, "r") as file:
        for layer in config["layers"]:
            kind = layer["class_name"]
            if kind == "Dense":
                name, activation = layer["config"]["name"], layer["config"]["activation"]
                if activation not in ("relu", "softmax"):
                    raise ValueError(f"Unsupported activation: {activation}")
                variables = file[f"layers/{name}/vars"]
                layers.append((variables["0"][()], variables["1"][()], activation))
            elif kind not in ("InputLayer", "Dropout"):  # these do nothing at prediction time
                raise ValueError(f"Unsupported layer: {kind}")
    return layers


dense_layers = load_dense_layers(MODEL_PATH)
classes = np.load(CLASSES_PATH, allow_pickle=True)


def predict_probabilities(x: np.ndarray) -> np.ndarray:
    for kernel, bias, activation in dense_layers:
        x = x @ kernel + bias
        if activation == "relu":
            x = np.maximum(x, 0)
        else:
            x = np.exp(x - x.max(axis=1, keepdims=True))
            x = x / x.sum(axis=1, keepdims=True)
    return x


# =========================
# Upload limits
# =========================
MAX_UPLOAD_BYTES = 10 * 1024 * 1024
MAX_IMAGE_PIXELS = 50_000_000


# Pillow compatibility for resize
if hasattr(Image, "Resampling"):
    RESAMPLE = Image.Resampling.LANCZOS
else:
    RESAMPLE = Image.LANCZOS


# =========================
# Helper: open image safely
# =========================
def open_image_from_bytes(image_bytes: bytes) -> Image.Image:
    try:
        image = Image.open(io.BytesIO(image_bytes))
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid image file.")

    # Check dimensions before decoding: a tiny file can expand to a huge image
    if image.width * image.height > MAX_IMAGE_PIXELS:
        raise HTTPException(status_code=413, detail="Image dimensions are too large.")

    # Image.open only reads the header, so damaged pixel data fails here
    try:
        # Phone cameras store the rotation as metadata instead of rotating pixels
        image = ImageOps.exif_transpose(image)

        # Handle transparency by pasting on white background
        if image.mode in ("RGBA", "LA") or "transparency" in image.info:
            image = image.convert("RGBA")
            background = Image.new("RGBA", image.size, (255, 255, 255, 255))
            background.paste(image, mask=image.getchannel("A"))
            image = background

        return image.convert("RGB")
    except Exception:
        raise HTTPException(status_code=400, detail="Image file is damaged or incomplete.")


# =========================
# Helper: match TMNIST centering
# =========================
def centered_offset(weights: np.ndarray) -> int:
    """
    Offset that puts the center of mass of a glyph at pixel 14 of 28,
    limited so the glyph is never cut by the canvas edge.
    """
    center = (weights * np.arange(len(weights))).sum() / weights.sum()
    return min(max(int(round(14 - center)), 0), 28 - len(weights))


# =========================
# Main preprocessing
# =========================
def preprocess_image(image_bytes: bytes) -> np.ndarray:
    """
    Strong preprocessing pipeline:
    1) open image
    2) grayscale
    3) autocontrast
    4) auto invert if background is bright
    5) threshold to binary
    6) crop around the character
    7) resize while keeping aspect ratio
    8) center by mass in a 28x28 black canvas, like the training images
    9) normalize and flatten
    """

    image = open_image_from_bytes(image_bytes)

    # Convert to grayscale
    image = image.convert("L")

    # Improve contrast
    image = ImageOps.autocontrast(image)

    # If image is mostly bright => probably white background + dark character
    # invert it to black background + white character
    if np.asarray(image).mean() > 127:
        image = ImageOps.invert(image)

    # Binary threshold
    # after inversion, character should be bright, background dark
    image = image.point(lambda p: 255 if p > 80 else 0)

    # Crop around non-zero pixels
    bbox = image.getbbox()
    if bbox is None:
        raise HTTPException(status_code=400, detail="No visible character found in image.")

    image = image.crop(bbox)

    # Resize so the longest side becomes 20 pixels
    w, h = image.size
    if w == 0 or h == 0:
        raise HTTPException(status_code=400, detail="Invalid cropped character.")

    scale = 20.0 / max(w, h)
    new_w = max(1, int(round(w * scale)))
    new_h = max(1, int(round(h * scale)))

    image = image.resize((new_w, new_h), RESAMPLE)

    # Create 28x28 black canvas and center character
    canvas = Image.new("L", (28, 28), color=0)
    glyph = np.array(image).astype("float32")
    if not glyph.any():
        raise HTTPException(status_code=400, detail="No visible character found in image.")

    x_offset = centered_offset(glyph.sum(axis=0))
    y_offset = centered_offset(glyph.sum(axis=1))
    canvas.paste(image, (x_offset, y_offset))

    # Convert to array
    final_array = np.array(canvas).astype("float32") / 255.0

    # Flatten to (1, 784)
    final_array = final_array.reshape(1, 784)

    return final_array


# =========================
# Routes
# =========================
# Browsers always ask for the newest page. Vercel keeps a copy near the visitor until the
# next deployment, so the page opens without waiting for a sleeping server.
PAGE_HEADERS = {
    "Cache-Control": "public, max-age=0, must-revalidate",
    "Vercel-CDN-Cache-Control": "max-age=86400",
}


@app.get("/")
def home():
    if not os.path.exists(INDEX_PATH):
        raise HTTPException(status_code=404, detail="index.html not found.")
    return FileResponse(INDEX_PATH, headers=PAGE_HEADERS)


@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/predict")
async def predict(file: UploadFile = File(...)):
    if not file.content_type or not file.content_type.startswith("image/"):
        raise HTTPException(status_code=400, detail="Please upload a valid image file.")

    image_bytes = await file.read(MAX_UPLOAD_BYTES + 1)

    if not image_bytes:
        raise HTTPException(status_code=400, detail="Empty image file.")

    if len(image_bytes) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Image file is larger than 10 MB.")

    # In a thread, so one large photo does not hold up everyone else's
    processed_image = await run_in_threadpool(preprocess_image, image_bytes)

    prediction_probs = predict_probabilities(processed_image)[0]

    predicted_index = int(np.argmax(prediction_probs))
    predicted_label = str(classes[predicted_index])
    confidence = float(prediction_probs[predicted_index])

    # Optional debug/helpful info: top 3 predictions
    top_indices = np.argsort(prediction_probs)[::-1][:3]
    top_predictions = [
        {
            "label": str(classes[i]),
            "confidence": float(prediction_probs[i])
        }
        for i in top_indices
    ]

    return {
        "predicted_label": predicted_label,
        "confidence": confidence,
        "top_predictions": top_predictions,
        # Used by the page to draw what the model read and how sure it is of every character
        "model_input": np.rint(processed_image[0] * 255).astype(int).tolist(),
        "probabilities": [round(float(p), 5) for p in prediction_probs]
    }