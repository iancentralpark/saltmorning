# SAT opening video

`public/img/sat-intro/intro.{mp4,webm}` is a 2.9 s clip generated with Higgsfield (Kling 2.5 Turbo Pro, image-to-video) from `frame.png`, the Salt Academy mascot on white. The clip has no text. "SALT ACADEMY / SAT PREP" is drawn in CSS (`sat-exam.css`) so the lettering stays sharp.

Regenerate (needs `HF_CREDENTIALS=ID:SECRET`):

```bash
python3 scripts/sat-intro/generate.py \
  https://api.higgsfield.ai/kling-video/v2.5-turbo/pro/image-to-video \
  scripts/sat-intro/frame.png /tmp/raw.mp4 scripts/sat-intro/prompt.txt \
  '{"duration":5,"cfg_scale":0.8,"negative_prompt":"morphing, redrawing, changed character design, shadow, new text, zoom, camera movement, hopping off the book, extra limbs, blur"}'
```

Then encode (near-white is pushed to pure white so the clip blends with the page):

```bash
F="scale=1920:1080,lutrgb=r='if(gt(val,234),255,val)':g='if(gt(val,234),255,val)':b='if(gt(val,234),255,val)',format=yuv420p"
ffmpeg -i /tmp/raw.mp4 -t 2.9 -an -vf "$F" -c:v libx264 -crf 21 -preset slow -movflags +faststart public/img/sat-intro/intro.mp4
ffmpeg -i /tmp/raw.mp4 -t 2.9 -an -vf "$F" -c:v libvpx-vp9 -b:v 0 -crf 32 -row-mt 1 public/img/sat-intro/intro.webm
```

The page plays it only when opened with `?assignment=` (a fresh start from the student home), never when resuming a running module, because the module timer runs on the server.
