// The guide tells the upload window which sample to put first and mark, while the guide waits for an upload.
let pick = null;
export const tourPick = { get: () => pick, set: (file) => { pick = file; } };
