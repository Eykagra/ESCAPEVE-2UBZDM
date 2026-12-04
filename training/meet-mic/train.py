"""Train the shipped tiny CNN using the two user-provided toolbar references.

Run from repository root: python training/meet-mic/train.py
Full screenshots are excluded from training; they are related, same-session smoke
tests, not independent evidence of generalization to other Meet users/layouts.
"""
import io
import json
import hashlib
import random
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter
import torch
from torch import nn

ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
SEED = 4126
SIZE = 24
CLASSES = ['other', 'muted', 'unmuted', 'camera', 'leave']
random.seed(SEED)
np.random.seed(SEED)
torch.manual_seed(SEED)
torch.set_num_threads(2)

# Centers in the supplied toolbar screenshots; all crops cover a 48px button.
ANNOTATIONS = {
    'muted-toolbar.png': [(86, 43, 1), (186, 43, 3), (578, 43, 4),
                          (46, 43, 0), (146, 43, 0), (250, 43, 0), (318, 43, 0), (386, 43, 0), (454, 43, 0), (512, 43, 0)],
    'unmuted-toolbar.png': [(70, 38, 2), (170, 38, 3), (562, 38, 4),
                            (29, 38, 0), (130, 38, 0), (234, 38, 0), (302, 38, 0), (370, 38, 0), (438, 38, 0), (496, 38, 0)],
}
references = {name: Image.open(HERE / 'references' / name).convert('RGB') for name in ANNOTATIONS}
examples = [[] for _ in CLASSES]
for name, labels in ANNOTATIONS.items():
    for x, y, label in labels:
        examples[label].append(references[name].crop((x-24, y-24, x+24, y+24)))


def augment(image, rng):
    # Scale/offset, resampling, brightness/color, codec noise and slight blur.
    side = rng.uniform(42, 56)
    dx, dy = rng.uniform(-3, 3), rng.uniform(-3, 3)
    image = image.transform((SIZE, SIZE), Image.Transform.EXTENT,
                            (24-side/2+dx, 24-side/2+dy, 24+side/2+dx, 24+side/2+dy),
                            resample=Image.Resampling.BILINEAR)
    image = ImageEnhance.Brightness(image).enhance(rng.uniform(.72, 1.25))
    image = ImageEnhance.Color(image).enhance(rng.uniform(.65, 1.3))
    if rng.random() < .3:
        image = image.filter(ImageFilter.GaussianBlur(rng.uniform(.1, .65)))
    if rng.random() < .35:
        buffer = io.BytesIO()
        image.save(buffer, format='JPEG', quality=rng.randint(45, 92))
        image = Image.open(io.BytesIO(buffer.getvalue())).convert('RGB')
    array = np.asarray(image, dtype=np.float32) / 255
    array += np.random.default_rng(rng.randrange(2**32)).normal(0, rng.uniform(0, .015), array.shape)
    return np.clip(array, 0, 1)


def data(count, seed):
    rng = random.Random(seed)
    images, labels = [], []
    for i in range(count):
        label = i % len(CLASSES)
        image = rng.choice(examples[label]).copy()
        if label == 0 and rng.random() < .45:
            # OOD controls: blank, text, geometric shapes, partial/covered icons.
            color = rng.choice([(48, 51, 53), (250, 220, 217), (20, 20, 20), (230, 45, 35)])
            image = Image.new('RGB', (48, 48), color)
            draw = ImageDraw.Draw(image)
            for _ in range(rng.randint(0, 5)):
                x, y = rng.randrange(8, 38), rng.randrange(8, 38)
                draw.line((x, y, x+rng.randrange(-10, 10), y+rng.randrange(-10, 10)),
                          fill=rng.choice(['white', 'black', '#aaaaaa']), width=rng.randrange(1, 4))
            if rng.random() < .3:
                draw.text((15, 14), rng.choice(['A', 'E', '1', '2', '+', '?']), fill='white')
        images.append(augment(image, rng))
        labels.append(label)
    return torch.tensor(np.array(images).transpose(0, 3, 1, 2)), torch.tensor(labels)


class MicNet(nn.Module):
    def __init__(self):
        super().__init__()
        self.layers = nn.Sequential(nn.Conv2d(3, 8, 3, padding=1), nn.ReLU(), nn.MaxPool2d(2),
                                    nn.Conv2d(8, 12, 3, padding=1), nn.ReLU(), nn.MaxPool2d(2),
                                    nn.Conv2d(12, 16, 3, padding=1), nn.ReLU(), nn.MaxPool2d(2),
                                    nn.Flatten(), nn.Linear(144, 5))

    def forward(self, x):
        return self.layers(x)


x, y = data(6000, SEED)
vx, vy = data(1500, SEED+1)
model = MicNet()
optimizer = torch.optim.AdamW(model.parameters(), lr=.003, weight_decay=.001)
loss_fn = nn.CrossEntropyLoss()
for epoch in range(20):
    model.train()
    order = torch.randperm(len(y))
    loss_total = 0
    for ids in order.split(128):
        optimizer.zero_grad()
        loss = loss_fn(model(x[ids]), y[ids])
        loss.backward()
        optimizer.step()
        loss_total += float(loss.detach()) * len(ids)
    model.eval()
    with torch.no_grad():
        accuracy = float((model(vx).argmax(1) == vy).float().mean())
    print(f'epoch {epoch+1:02d}: loss={loss_total/len(y):.4f} augmented validation={accuracy:.4%}', flush=True)

with torch.no_grad():
    probabilities = model(vx).softmax(1)
    confusion = torch.zeros((5, 5), dtype=torch.int64)
    for truth, prediction in zip(vy, probabilities.argmax(1)):
        confusion[truth, prediction] += 1

layers = []
for layer in model.layers:
    if isinstance(layer, nn.Conv2d):
        layers.append({'type': 'conv', 'input': layer.in_channels, 'output': layer.out_channels,
                       'weights': layer.weight.detach().flatten().tolist(), 'bias': layer.bias.detach().tolist()})
    elif isinstance(layer, nn.Linear):
        layers.append({'type': 'linear', 'input': layer.in_features, 'output': layer.out_features,
                       'weights': layer.weight.detach().flatten().tolist(), 'bias': layer.bias.detach().tolist()})


def rounded(value):
    if isinstance(value, float):
        return round(value, 7)
    if isinstance(value, list):
        return [rounded(item) for item in value]
    if isinstance(value, dict):
        return {key: rounded(item) for key, item in value.items()}
    return value


export = rounded({'version': 1, 'size': SIZE, 'classes': CLASSES, 'layers': layers})
target = ROOT / 'public' / 'models' / 'meet-mic-model.js'
target.parent.mkdir(parents=True, exist_ok=True)
target.write_text('// Generated by training/meet-mic/train.py; do not edit weights.\nexport default '
                  + json.dumps(export, separators=(',', ':')) + ';\n', encoding='utf-8')
report = {
    'seed': SEED, 'torch': torch.__version__, 'classes': CLASSES,
    'training_samples': len(y), 'augmented_validation_samples': len(vy),
    'augmented_validation_accuracy': accuracy, 'confusion_matrix': confusion.tolist(),
    'parameters': sum(p.numel() for p in model.parameters()), 'export_bytes': target.stat().st_size,
    'source_sha256': {name: hashlib.sha256((HERE/'references'/name).read_bytes()).hexdigest() for name in ANNOTATIONS},
    'limitation': 'Two toolbar images from one user/session. Augmented validation shares source images with training; '
                  'full-screen fixtures are related same-session smoke tests. No independent real-call accuracy claim.',
}
(HERE / 'training-report.json').write_text(json.dumps(report, indent=2)+'\n', encoding='utf-8')
# Numerical parity fixtures for the independent JavaScript inference implementation.
fixture = {'pixels': np.rint(vx[:10].permute(0, 2, 3, 1).numpy()*255).astype(np.uint8).reshape(10, -1).tolist()}
with torch.no_grad():
    inputs = torch.tensor(np.array(fixture['pixels'], dtype=np.float32).reshape(10, SIZE, SIZE, 3).transpose(0, 3, 1, 2)/255)
    fixture['logits'] = model(inputs).tolist()
(ROOT/'test'/'fixtures'/'meet-mic'/'inference-parity.json').write_text(json.dumps(rounded(fixture)), encoding='utf-8')
print(json.dumps(report, indent=2), flush=True)
