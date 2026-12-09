// Scoped to the widget's shadow root, so the host page's CSS cannot leak in or out.
export const styles = `
:host {
  --harbor-accent: #D4441F;
  --harbor-bg: #ffffff;
  --harbor-surface: #f1f1f1;
  --harbor-text: #262626;
  --harbor-muted: #737373;
  --harbor-border: #ebebeb;
  all: initial;
  position: fixed;
  right: 20px;
  bottom: 20px;
  z-index: 2147483000;
  font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  -webkit-font-smoothing: antialiased;
  color: var(--harbor-text);
}
@media (prefers-color-scheme: dark) {
  :host {
    --harbor-bg: #171717;
    --harbor-surface: #262626;
    --harbor-text: #ededed;
    --harbor-muted: #a3a3a3;
    --harbor-border: #2e2e2e;
  }
}
* { box-sizing: border-box; }
button { font: inherit; cursor: pointer; border: 0; }
svg { width: 22px; height: 22px; display: block; }

.launcher {
  position: relative;
  width: 56px;
  height: 56px;
  border-radius: 50%;
  background: var(--harbor-accent);
  color: #fff;
  display: grid;
  place-items: center;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.16), 0 2px 6px rgba(0, 0, 0, 0.08);
  transition: transform 0.15s ease;
}
.launcher:hover { transform: scale(1.06); }
.launcher:focus-visible, button:focus-visible { outline: 2px solid var(--harbor-accent); outline-offset: 2px; }
.launcher svg { width: 24px; height: 24px; }
.launcher .icon-chat, .launcher .icon-close { position: absolute; display: grid; place-items: center; transition: transform 0.2s ease, opacity 0.2s ease; }
.launcher .icon-close { opacity: 0; transform: rotate(-90deg) scale(0.6); }
.launcher[aria-expanded="true"] .icon-chat { opacity: 0; transform: rotate(90deg) scale(0.6); }
.launcher[aria-expanded="true"] .icon-close { opacity: 1; transform: none; }
.badge {
  position: absolute;
  top: -2px;
  right: -2px;
  min-width: 20px;
  height: 20px;
  padding: 0 6px;
  border-radius: 10px;
  background: #e5484d;
  color: #fff;
  font-size: 11px;
  font-weight: 700;
  display: grid;
  place-items: center;
}
.badge[hidden] { display: none; }

.panel {
  position: absolute;
  right: 0;
  bottom: 74px;
  width: 360px;
  height: min(560px, calc(100vh - 110px));
  display: flex;
  flex-direction: column;
  background: var(--harbor-bg);
  border: 1px solid var(--harbor-border);
  border-radius: 16px;
  overflow: hidden;
  box-shadow: 0 24px 60px -12px rgba(0, 0, 0, 0.28), 0 2px 8px rgba(0, 0, 0, 0.06);
  transform-origin: bottom right;
  animation: harbor-in 0.18s ease-out;
}
@keyframes harbor-in { from { opacity: 0; transform: translateY(8px) scale(0.98); } }
@media (prefers-reduced-motion: reduce) { .panel, .launcher span { animation: none; transition: none; } }
.panel[hidden] { display: none; }
@media (max-width: 480px) {
  .panel { position: fixed; inset: 0; width: auto; height: auto; border-radius: 0; bottom: 0; }
}

header {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 14px 12px 14px 16px;
  background: var(--harbor-accent);
  color: #fff;
}
.avatar {
  width: 36px;
  height: 36px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.2);
  display: grid;
  place-items: center;
  font-weight: 600;
  font-size: 15px;
  flex: none;
}
.heading { flex: 1; min-width: 0; }
.title { font-size: 15px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.subtitle { font-size: 12px; opacity: 0.85; margin-top: 1px; display: flex; align-items: center; gap: 5px; }
.subtitle::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: #4ade80; }
.icon { background: transparent; color: inherit; padding: 6px; border-radius: 8px; }
.icon:hover { background: rgba(255, 255, 255, 0.15); }
.attach { color: var(--harbor-muted); padding: 5px; margin-left: -6px; flex: none; }
.attach:hover { color: var(--harbor-text); background: var(--harbor-surface); }

.messages {
  flex: 1;
  margin: 0;
  padding: 16px 14px;
  list-style: none;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.msg {
  flex: none;
  max-width: 82%;
  padding: 8px 12px;
  border-radius: 18px;
  font-size: 14px;
  line-height: 1.45;
  white-space: pre-wrap;
  word-wrap: break-word;
}
.msg.business { align-self: flex-start; background: var(--harbor-surface); border-bottom-left-radius: 6px; }
.msg.visitor { align-self: flex-end; background: var(--harbor-accent); color: #fff; border-bottom-right-radius: 6px; }
.msg.sending { opacity: 0.6; }
.msg.has-media { padding: 3px; overflow: hidden; }
/* A photo without text stands on its own, without a bubble around it. */
.msg.has-media:not(:has(.caption)) { padding: 0; background: transparent; border-radius: 15px; }
.photos { display: grid; gap: 3px; border-radius: 15px; overflow: hidden; }
.photos.many { grid-template-columns: 1fr 1fr; }
.photos a { display: block; }
.photos img { display: block; width: 100%; max-height: 240px; object-fit: cover; background: rgba(0, 0, 0, 0.06); }
.photos.many img { aspect-ratio: 1; }
.files { display: flex; flex-direction: column; gap: 4px; padding: 4px; }
.files audio, .files video { width: 100%; max-width: 260px; border-radius: 10px; }
.files .file { display: block; padding: 8px 10px; border-radius: 10px; background: rgba(0, 0, 0, 0.05); color: inherit; text-decoration: none; word-break: break-all; }
.msg.has-media .caption { padding: 5px 9px 4px; }
/* Product cards: a row the customer scrolls sideways, each with its photo, name, price, stock, why, and a button. */
.msg.has-cards { max-width: 100%; padding: 0; background: transparent; }
.cards { display: flex; gap: 8px; overflow-x: auto; padding-bottom: 4px; white-space: normal; }
.card { flex: none; width: 168px; display: flex; flex-direction: column; border-radius: 14px; overflow: hidden; background: var(--harbor-surface); box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.06); }
.card img { width: 100%; aspect-ratio: 1; object-fit: cover; background: rgba(0, 0, 0, 0.06); }
.card-body { display: flex; flex-direction: column; gap: 3px; padding: 8px 10px 10px; font-size: 13px; }
.card-body b { font-weight: 600; line-height: 1.3; }
.card-price { font-size: 12px; opacity: 0.7; }
.card-why { font-size: 12px; padding: 4px 6px; border-radius: 6px; background: rgba(0, 0, 0, 0.05); }
.artifact { width: 100%; border-radius: 14px; overflow: hidden; background: var(--harbor-bg); box-shadow: inset 0 0 0 1px var(--harbor-border); font-size: 13px; }
.artifact-head { display: flex; align-items: center; gap: 8px; padding: 10px 12px; background: var(--harbor-accent); color: #fff; }
.artifact-order { margin-left: auto; font-size: 11px; padding: 1px 6px; border-radius: 5px; background: rgba(255, 255, 255, 0.18); }
.artifact ol { list-style: none; margin: 0; padding: 0; }
.artifact-step { display: flex; flex-direction: column; gap: 6px; padding: 9px 12px; border-top: 1px solid var(--harbor-border); }
.artifact-step:first-child { border-top: 0; }
.artifact-q { color: var(--harbor-text); }
.artifact-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.artifact-chip { padding: 5px 11px; border-radius: 999px; border: 0; background: var(--harbor-bg); box-shadow: inset 0 0 0 1px var(--harbor-border); color: var(--harbor-text); font: inherit; font-size: 12.5px; font-weight: 500; cursor: pointer; }
.artifact-chip:disabled { cursor: default; opacity: 0.55; }
.artifact-chip.picked { background: var(--harbor-accent); color: #fff; box-shadow: none; opacity: 1; }
.artifact-line { font-weight: 500; color: #17804a; }
.artifact-step.no .artifact-line, .artifact-step.show .artifact-line { color: var(--harbor-muted); font-weight: 400; }
.artifact-link { width: fit-content; color: var(--harbor-text); font-size: 12px; font-weight: 500; }
.artifact-input { display: flex; gap: 6px; }
.artifact-input input { flex: 1; min-width: 0; padding: 7px 10px; border-radius: 9px; border: 1px solid var(--harbor-border); font: inherit; }
.artifact-input button { padding: 0 12px; border-radius: 9px; border: 0; background: var(--harbor-accent); color: #fff; font: inherit; cursor: pointer; }
.artifact-error { margin: 0; padding: 8px 12px; border-top: 1px solid var(--harbor-border); color: #c23a22; }
.artifact-compare { display: grid; column-gap: 10px; row-gap: 3px; }
.artifact-product { display: flex; flex-direction: column; gap: 6px; }
.artifact-product img, .artifact-photo { display: block; width: 100%; aspect-ratio: 1; border-radius: 8px; object-fit: cover; background: var(--harbor-border); }
.artifact-product b { font-size: 12px; font-weight: 500; line-height: 1.3; color: var(--harbor-text); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.artifact-row { grid-column: 1 / -1; margin-top: 6px; font-size: 10px; letter-spacing: 0.05em; text-transform: uppercase; color: var(--harbor-muted); }
.artifact-cell { font-size: 12px; line-height: 1.35; color: var(--harbor-text); }
.artifact-pick { margin-top: 8px; padding: 5px 8px; border-radius: 999px; border: 0; background: var(--harbor-accent); color: #fff; font: inherit; font-size: 12px; font-weight: 500; cursor: pointer; }
.artifact-pick:disabled { cursor: default; }
.artifact-pick.faded { background: var(--harbor-bg); color: var(--harbor-text); box-shadow: inset 0 0 0 1px var(--harbor-border); }
.faded { opacity: 0.55; }
.artifact-done { margin: 4px 12px 12px; padding: 8px 10px; border-radius: 9px; background: #eaf5ee; color: #17804a; font-weight: 500; }
.card-button { margin-top: 4px; padding: 7px; border-radius: 9px; border: 0; background: var(--harbor-accent); color: #fff; font: inherit; font-size: 13px; font-weight: 600; text-align: center; text-decoration: none; cursor: pointer; }
.suggestions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 6px; }
.suggestions button {
  font: inherit;
  font-size: 13px;
  padding: 6px 12px;
  border-radius: 999px;
  border: 1px solid var(--harbor-accent);
  background: transparent;
  color: var(--harbor-accent);
  cursor: pointer;
}
.suggestions button:hover { background: var(--harbor-accent); color: #fff; }
.msg.typing { display: flex; gap: 4px; padding: 12px 14px; }
.msg.typing span {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--harbor-muted);
  animation: blink 1.2s infinite ease-in-out;
}
.msg.typing span:nth-child(2) { animation-delay: 0.15s; }
.msg.typing span:nth-child(3) { animation-delay: 0.3s; }
@keyframes blink { 0%, 80%, 100% { opacity: 0.3; } 40% { opacity: 1; } }

.error { margin: 0 16px 8px; padding: 8px 10px; border-radius: 10px; background: #fee2e2; color: #991b1b; font-size: 13px; }
.error[hidden] { display: none; }

form {
  display: flex;
  align-items: flex-end;
  gap: 6px;
  margin: 0 12px 10px;
  padding: 6px 6px 6px 12px;
  border: 1px solid var(--harbor-border);
  border-radius: 14px;
  background: var(--harbor-bg);
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}
form:focus-within { border-color: var(--harbor-accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--harbor-accent) 18%, transparent); }
textarea {
  flex: 1;
  resize: none;
  border: 0;
  padding: 7px 0;
  font: inherit;
  font-size: 14px;
  line-height: 1.4;
  color: var(--harbor-text);
  background: transparent;
  outline: none;
  max-height: 120px;
}
textarea::placeholder { color: var(--harbor-muted); }
.send { background: var(--harbor-accent); color: #fff; width: 32px; height: 32px; border-radius: 50%; display: grid; place-items: center; padding: 0; flex: none; }
.send svg { width: 18px; height: 18px; }
.send:hover { filter: brightness(0.95); background: var(--harbor-accent); }

footer { text-align: center; font-size: 11px; color: var(--harbor-muted); padding: 0 0 10px; }
footer a { color: inherit; font-weight: 600; text-decoration: none; }
.email-ask, .details, .code-ask { list-style: none; align-self: stretch; }
.code-ask form { border: 1px solid var(--harbor-border); border-radius: 12px; padding: 10px 12px; display: grid; gap: 8px; font-size: 13px; }
.code-ask input { height: 42px; border: 1px solid var(--harbor-border); border-radius: 8px; padding: 0 10px; background: var(--harbor-bg); color: var(--harbor-text); font: 600 20px/1 ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: .45em; text-align: center; }
.code-ask input:focus { outline: 2px solid var(--harbor-accent); outline-offset: -1px; }
.code-ask .resend { justify-self: start; border: 0; background: none; padding: 0; color: var(--harbor-accent); font: inherit; font-weight: 600; cursor: pointer; }
.code-ask .resend:disabled { color: var(--harbor-muted); font-weight: 400; cursor: default; }
.details form { border: 1px solid var(--harbor-border); border-radius: 12px; padding: 10px 12px; display: grid; gap: 8px; font-size: 13px; }
.details input { height: 34px; border: 1px solid var(--harbor-border); border-radius: 8px; padding: 0 8px; font: inherit; background: var(--harbor-bg); color: var(--harbor-text); }
.details button { height: 34px; border: 0; border-radius: 8px; background: var(--harbor-accent); color: #fff; font: inherit; font-weight: 600; cursor: pointer; }
.panel.asking > form { display: none; }
.email-ask form { border: 1px solid var(--harbor-border); border-radius: 12px; padding: 10px 12px; display: grid; gap: 8px; font-size: 13px; }
.email-ask .row { display: flex; gap: 6px; }
.email-ask input { flex: 1; min-width: 0; height: 32px; border: 1px solid var(--harbor-border); border-radius: 8px; padding: 0 8px; font: inherit; background: var(--harbor-bg); color: var(--harbor-text); }
.email-ask button[type=submit] { height: 32px; border: 0; border-radius: 8px; padding: 0 12px; background: var(--harbor-accent); color: #fff; font: inherit; font-weight: 600; cursor: pointer; }
.email-ask .skip { justify-self: start; border: 0; background: none; padding: 0; color: var(--harbor-muted); font: inherit; cursor: pointer; }
`
