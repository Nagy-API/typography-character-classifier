# Typography Character Classifier using ANN + FastAPI

**Live app: [typography-character-classifier.vercel.app](https://typography-character-classifier.vercel.app)**

Meet Gulp, a character that reads characters. Draw a letter, number or symbol, or throw it one from the heap. It swallows it, chews it down to the 28 × 28 pixels a small neural network reads, and its body turns into the character it recognised.

![Gulp after eating a g](screenshots/01_reads_a_character.jpg)

The network picks one of 94 characters. It was trained on the TMNIST Alphabet dataset with Keras and is served by FastAPI.

## The Bug Worth Reading About

The network scored 90% on its test set. On a sample of 2,091 dataset images, it read 91% correctly when fed the pixels directly, but only **73%** when the same images went through the app.

The training images are centered by their center of mass, like MNIST. The app centered the bounding box instead, so lopsided characters arrived a few pixels off: an Arial `F` was read as `E` with 88% confidence, and an `L` as `U` with 91%.

Centering the same way as the training data brought the app to **88%** without retraining.

---

## Project Objective

The goal of this project is to build, train, evaluate, and deploy an Artificial Neural Network (ANN) that can classify character images into one of 94 classes:

- Digits
- Lowercase letters
- Uppercase letters
- Special symbols

---

## More Screens

While Gulp is chewing, its belly shows the exact pixels the model received:

![The 28 by 28 input inside the belly](screenshots/02_what_the_model_reads.jpg)

---

## Kaggle Notebook

The training notebook is also available on Kaggle:

[View Kaggle Notebook](https://www.kaggle.com/code/mlnagy/tmnist-ann-character-classifier)

---

## Dataset

The project uses the **TMNIST Alphabet (94 characters)** dataset from Kaggle.

Dataset link:

[TMNIST Alphabet 94 Characters Dataset](https://www.kaggle.com/datasets/nikbearbrown/tmnist-alphabet-94-characters)

Dataset structure:

| Column | Description |
|---|---|
| `names` | Font style name |
| `labels` | Target character |
| `1` to `784` | Grayscale pixel values from 0 to 255 |

Each image is represented as a flattened `28 × 28` grayscale image, so each sample has `784` pixel values.

---

## Project Pipeline

### 1. Data Preprocessing

The CSV file is loaded using Pandas.

Preprocessing steps:

- Separate features `X` and labels `y`
- Normalize pixel values from `0–255` to `0–1`
- Encode labels using `LabelEncoder`
- Split the data into:
  - Training set
  - Validation set
  - Test set

Since the labels were encoded as integer values using `LabelEncoder`, the model uses:

```text
sparse_categorical_crossentropy
```

If one-hot encoding was used instead, `categorical_crossentropy` would be the suitable loss function.

---

### 2. ANN Model Architecture

The model is a fully connected neural network.

Architecture:

```text
Input Layer: 784 neurons
Dense Layer: 512 neurons + ReLU
Dropout: 0.3
Dense Layer: 256 neurons + ReLU
Dropout: 0.3
Output Layer: 94 neurons + Softmax
```

The output layer has `94` neurons because the dataset contains `94` character classes.

---

### 3. Model Training

Training setup:

| Item | Value |
|---|---|
| Optimizer | Adam |
| Loss | Sparse Categorical Crossentropy |
| Metric | Accuracy |
| Epochs | 10 |
| Batch size | 256 |

Validation data was used during training to monitor model performance and detect overfitting or underfitting.

---

### 4. Model Evaluation

The model was evaluated using:

- Test accuracy
- Accuracy on unseen fonts
- Classification report
- Confusion matrix
- Top confusion pairs

Final result:

```text
Validation Accuracy: ~89.99%
Test Accuracy: ~90.01%
Test Loss: ~0.3065
```

The test split is random, so the same font can appear in both training and testing. To check that this does not inflate the score, the same network was trained again with whole font families kept out of training. It reached **~89.6%** on 378 font families it had never seen.

Most common mistakes were between visually similar characters, such as:

```text
w / W
X / x
V / v
c / C
O / 0 / o
I / l / |
- / _
```

This is expected because many characters look very similar in different font styles.

---

### 5. Visualization

The notebook includes plots for:

- Training vs Validation Accuracy
- Training vs Validation Loss

These plots help check whether the model is improving normally, overfitting, or underfitting.

---

### 6. Prediction System

The prediction system:

1. Takes an image and applies the phone camera rotation if there is one
2. Converts it to grayscale
3. Crops the character and resizes its longest side to `20` pixels
4. Places it on a `28 × 28` canvas, centered by its center of mass like the training images
5. Normalizes pixel values
6. Flattens it to `784` values
7. Predicts the class
8. Converts the predicted index back to the original character

The label mapping is saved in:

```text
models/label_classes.npy
```

---

### 7. FastAPI Deployment

The model is deployed using FastAPI.

The API reads the weights from `tmnist_ann_model.keras` and runs the network with NumPy. It gives the same predictions as Keras without installing TensorFlow, which is too large for hosts like Vercel.

The API contains:

| Endpoint | Method | Description |
|---|---|---|
| `/` | GET | Opens the frontend |
| `/predict` | POST | Receives an image and returns prediction |
| `/health` | GET | Simple health check |

Uploads are limited to 10 MB and 50 megapixels. Larger images return `413`, and invalid or damaged images return `400`.

The `/predict` endpoint returns JSON. `model_input` holds the 784 pixels the model read and `probabilities` holds all 94 characters in ASCII order (both shortened here):

```json
{
  "predicted_label": "A",
  "confidence": 0.92,
  "top_predictions": [
    {
      "label": "A",
      "confidence": 0.92
    }
  ],
  "model_input": [0, 0, 12],
  "probabilities": [0.0, 0.00001]
}
```

---

## Frontend Features

A single page in plain HTML, CSS and JavaScript, with no build step.

- Draw anywhere with a mouse or finger, throw or tap a character from the heap, upload or drop a photo, or press any character key
- A soft body that melts into the answer. Each character is a distance field and an inflated height map, blended with a spring and lit in a WebGL shader
- When the model is torn between two characters, the body moves between both, spending as long in each as the model believes in it
- The exact 28 × 28 input the model received, shown in the belly
- The top 3 guesses with their confidence, and an honest answer when it gets a character from the heap wrong
- A heap of characters in 11 fonts from the dataset, with its own small physics
- Works with a keyboard and respects reduced motion

The model learned printed type, so neat drawings work better than handwriting.

---

## Project Structure

```text
typography-character-classifier/
│
├── app/
│   ├── main.py
│   ├── index.html
│   └── static/          # styles, scripts, fonts
│
├── models/
│   ├── tmnist_ann_model.keras
│   └── label_classes.npy
│
├── notebook/
│   └── tmnist_ann_training.ipynb
│
├── sample_inputs/
│   ├── sample_5.png
│   ├── sample_A.png
│   ├── sample_W.png
│   └── sample_question_mark.png
│
├── screenshots/
│   ├── 01_reads_a_character.jpg
│   └── 02_what_the_model_reads.jpg
│
├── tests/
│   └── test_app.py
│
├── requirements.txt
├── requirements-notebook.txt
├── .gitignore
├── LICENSE
└── README.md
```

---

## How to Run the Project

### 1. Clone the repository

```bash
git clone https://github.com/Nagy-API/typography-character-classifier.git
cd typography-character-classifier
```

### 2. Create a virtual environment

```bash
python -m venv venv
```

### 3. Activate the environment

On Windows PowerShell:

```bash
venv\Scripts\activate
```

If PowerShell blocks activation, run:

```bash
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
venv\Scripts\activate
```

### 4. Install requirements

```bash
pip install -r requirements.txt
```

To work on the training notebook, install its extra libraries too:

```bash
pip install -r requirements-notebook.txt
```

### 5. Start the FastAPI server

```bash
uvicorn app.main:app --reload
```

### 6. Open the app

Open this URL in your browser:

```text
http://127.0.0.1:8000
```

---

## Run the Tests

```bash
python -m unittest discover tests
```

---

## Sample Inputs

The repository includes a few sample images inside:

```text
sample_inputs/
```

These images can be used to quickly test the upload prediction feature.

---

## Important Notes

Do not upload these files or folders to GitHub:

```text
venv/
data/
kaggle.json
__pycache__/
```

The dataset is not included in the repository because it is large. It can be downloaded from Kaggle.

---

## Technologies Used

- Python
- Pandas
- NumPy
- TensorFlow / Keras
- Scikit-learn
- Matplotlib
- Seaborn
- FastAPI
- Uvicorn
- Pillow
- HTML
- CSS
- JavaScript

---

## Limitations

The model was trained on typographic characters generated from fonts, not handwritten characters.

Because of that, hand-drawn characters may have lower confidence than uploaded printed characters.

---

## Future Improvements

Possible improvements:

- Replace the ANN with a CNN for better image feature extraction
- Add more handwritten-like samples
- Add data augmentation
- Add Docker support
- Improve preprocessing for hand-drawn characters

---

## Author

**Youssef Nagy**: [youssefnagy.cc](https://youssefnagy.cc/)

The fonts in `app/static/fonts` are under the SIL Open Font License. Their copyright notices are in `OFL.txt` there.
