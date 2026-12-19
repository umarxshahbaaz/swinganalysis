// Copies MediaPipe's WebAssembly files into public/ so Vite serves them
// from the same origin. Runs automatically before `npm run dev` and `build`.
import { cpSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const from = path.join(root, 'node_modules/@mediapipe/tasks-vision/wasm');
const to = path.join(root, 'public/mediapipe-wasm');
mkdirSync(to, { recursive: true });
cpSync(from, to, { recursive: true });
console.log('Copied MediaPipe wasm to public/mediapipe-wasm');
