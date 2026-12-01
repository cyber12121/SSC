// The app supplies its existing Firebase session to embedded pages. Direct book links
// use the same reader with the current browser's Firebase sign-in.
const progressStyle = document.createElement('link');
progressStyle.rel = 'stylesheet';
progressStyle.href = '/murphy/assets/progress.css';
document.head.append(progressStyle);
window.murphyEarlyEdits = {};
window.bufferMurphyEdit = event => Object.assign(window.murphyEarlyEdits, event.detail);
window.addEventListener('murphy-edit', window.bufferMurphyEdit);
if (window === window.parent || window.name !== 'cgl-murphy') {
  import('/murphy-reader.js').then(module => module.openStandaloneReader()).catch(() => {
    const notice = document.createElement('p');
    notice.textContent = 'Progress could not load. Reopen the reader to try again.';
    document.querySelector('main')?.prepend(notice);
  });
}
