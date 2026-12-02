# Wake word models (openWakeWord v0.5.1)

- `melspectrogram.onnx`, `embedding_model.onnx`: shared openWakeWord models (code Apache 2.0).
- `hey_cal.onnx`: our own **"Hey Cal"** model (Dec 2 2026), trained with the openWakeWord training notebook on its non-commercial training data, so the same non-commercial terms apply. Checked at threshold 0.5: 9 of 10 test voices heard, look-alike phrases ignored (only "Hey Carl" also wakes it).
- `hey_jarvis_v0.1.onnx`: the free **test word** used before "Hey Cal" was trained (kept as a fallback). openWakeWord pre-trained models are licensed CC BY-NC-SA 4.0 (non-commercial).
- `word.json`: which word the planner listens for. Training "Hey Cal": `docs/hey-cal-training.md`.

Source: https://github.com/dscripka/openWakeWord/releases/tag/v0.5.1
