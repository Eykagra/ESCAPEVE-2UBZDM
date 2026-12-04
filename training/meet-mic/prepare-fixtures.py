"""Prepare compressed raw frames for dependency-free Node detector smoke tests."""
import base64
import io
import json
import zlib
from pathlib import Path
from PIL import Image, ImageDraw, ImageEnhance

ROOT = Path(__file__).resolve().parents[2]
FIXTURES = ROOT / 'test' / 'fixtures' / 'meet-mic'
frames = []


def add(name, image, expected):
    # Same downsampling and lower-screen search area as browser runtime.
    scale = min(1, 960 / image.width)
    image = image.resize((round(image.width * scale), round(image.height * scale)), Image.Resampling.BILINEAR)
    if image.height > 160:
        image = image.crop((0, max(0, image.height - min(200, round(image.height * .28))), image.width, image.height))
    raw = image.convert('RGBA').tobytes()
    frames.append({'name': name, 'width': image.width, 'height': image.height, 'expected': expected,
                   'rgba': base64.b64encode(zlib.compress(raw)).decode()})


for state in ['muted', 'unmuted']:
    source = Image.open(FIXTURES / f'{state}-screen.png').convert('RGB')
    add(f'{state} full screenshot', source, state)
    for factor in [.65, .8, 1.25, 1.5]:
        add(f'{state} resized {factor}', source.resize((round(source.width*factor), round(source.height*factor)), Image.Resampling.BILINEAR), state)
    for brightness in [.8, 1.15]:
        add(f'{state} brightness {brightness}', ImageEnhance.Brightness(source).enhance(brightness), state)
    buffer = io.BytesIO(); source.save(buffer, format='JPEG', quality=55)
    add(f'{state} JPEG quality 55', Image.open(io.BytesIO(buffer.getvalue())), state)
    # Shift complete toolbar; preserve layout between controls.
    shifted = source.copy()
    draw = ImageDraw.Draw(shifted); draw.rectangle((400, 600, 1100, source.height), fill='#121212')
    shifted.paste(source.crop((447, 603, 1068, source.height)), (600, 575))
    add(f'{state} shifted toolbar', shifted, state)
    hidden = source.copy(); draw = ImageDraw.Draw(hidden)
    draw.rectangle((0, 600, source.width, source.height), fill='#121212')
    add(f'{state} hidden toolbar with participant badges remaining', hidden, 'unknown')
    covered = source.copy(); draw = ImageDraw.Draw(covered)
    draw.rectangle((490, 605, 553, source.height), fill='#121212')
    add(f'{state} covered mic while camera remains', covered, 'unknown')
    missing_camera = source.copy(); draw = ImageDraw.Draw(missing_camera)
    draw.rectangle((590, 605, 660, source.height), fill='#121212')
    add(f'{state} missing camera context', missing_camera, 'unknown')
    missing_leave = source.copy(); draw = ImageDraw.Draw(missing_leave)
    draw.rectangle((970, 605, 1065, source.height), fill='#121212')
    add(f'{state} missing hangup context', missing_leave, 'unknown')
    ambiguous = source.copy()
    ambiguous.paste(source.crop((447, 603, 1068, source.height)), (447, 515))
    add(f'{state} duplicated toolbar is ambiguous', ambiguous, 'unknown')

for state in ['muted', 'unmuted']:
    add(f'{state} training toolbar reference (not held out)', Image.open(ROOT/'training'/'meet-mic'/'references'/f'{state}-toolbar.png'), state)

add('blank dark frame', Image.new('RGB', (960, 180), '#121212'), 'unknown')
(FIXTURES / 'detector-frames.json').write_text(json.dumps(frames, separators=(',', ':')), encoding='utf-8')
print(f'Wrote {len(frames)} smoke-test frames')
