import { L } from './i18n.js';
// The guide tells the upload window which sample to put first and mark, while the guide waits for an upload.
let pick = null;
export const tourPick = { get: () => pick, set: (file) => { pick = file; } };
// while the guide runs, the upload window offers only the paper the guide asks for
let on = false;
export const tourOn = { get: () => on, set: (v) => { on = Boolean(v); } };

// the two notes of the open-concern story, shared by the judges' tile and the guide
export const CONCERN_NOTE_A = () => L('We took Youssef to the urologist because of burning when he passes urine. He asked for a urine test, and based on its report he asked for a urine culture.', 'ذهبنا بيوسف لطبيب المسالك بسبب حرقان عند التبول، فطلب تحليل بول، وبناءً على التقرير طلب مزرعة بول.');
export const CONCERN_NOTE_D = () => L('Youssef is comfortable now: his sinuses are better and the burning when he passes urine has gone, so I felt there was no need to follow up with the urologist.', 'يوسف ارتاح الآن: الجيوب الأنفية تحسنت وحرقان البول راح، فرأيت أنه لا داعي للمتابعة مع طبيب المسالك.');
