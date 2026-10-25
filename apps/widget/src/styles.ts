// Scoped to the widget's shadow root, so the host page's CSS cannot leak in or out.
export const styles = `
:host {
  --omni-accent: #D4441F;
  --omni-bg: #ffffff;
  --omni-surface: #f6f3ef;
  --omni-text: #1c1917;
  --omni-muted: #78716c;
  --omni-border: #e8e1d9;
  all: initial;
  position: fixed;
  right: 20px;
  bottom: 20px;
  z-index: 2147483000;
  font-family: Manrope, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  color: var(--omni-text);
}
@media (prefers-color-scheme: dark) {
  :host {
    --omni-bg: #1d1916;
    --omni-surface: #2a2420;
    --omni-text: #f5f1ec;
    --omni-muted: #a8a29e;
    --omni-border: #3a322c;
  }
}
* { box-sizing: border-box; }
button { font: inherit; cursor: pointer; border: 0; }
svg { width: 22px; height: 22px; display: block; }

.launcher {
  position: relative;
  width: 58px;
  height: 58px;
  border-radius: 50%;
  background: var(--omni-accent);
  color: #fff;
  display: grid;
  place-items: center;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.18);
  transition: transform 0.15s ease;
}
.launcher:hover { transform: scale(1.05); }
.launcher svg { width: 26px; height: 26px; }
.badge {
  position: absolute;
  top: -2px;
  right: -2px;
  min-width: 20px;
  height: 20px;
  padding: 0 6px;
  border-radius: 10px;
  background: #1c1917;
  color: #fff;
  font-size: 12px;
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
  background: var(--omni-bg);
  border: 1px solid var(--omni-border);
  border-radius: 18px;
  overflow: hidden;
  box-shadow: 0 20px 50px rgba(0, 0, 0, 0.2);
}
.panel[hidden] { display: none; }
@media (max-width: 480px) {
  .panel { position: fixed; inset: 0; width: auto; height: auto; border-radius: 0; bottom: 0; }
}

header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 16px;
  background: var(--omni-accent);
  color: #fff;
}
.title { font-size: 16px; font-weight: 700; }
.subtitle { font-size: 12px; opacity: 0.85; margin-top: 2px; }
.icon { background: transparent; color: inherit; padding: 6px; border-radius: 8px; }
.icon:hover { background: rgba(255, 255, 255, 0.15); }

.messages {
  flex: 1;
  margin: 0;
  padding: 16px;
  list-style: none;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.msg {
  max-width: 80%;
  padding: 9px 12px;
  border-radius: 16px;
  font-size: 14px;
  line-height: 1.45;
  white-space: pre-wrap;
  word-wrap: break-word;
}
.msg.business { align-self: flex-start; background: var(--omni-surface); border-bottom-left-radius: 4px; }
.msg.visitor { align-self: flex-end; background: var(--omni-accent); color: #fff; border-bottom-right-radius: 4px; }
.msg.sending { opacity: 0.6; }
.msg.typing { display: flex; gap: 4px; padding: 12px 14px; }
.msg.typing span {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--omni-muted);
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
  gap: 8px;
  padding: 10px 12px;
  border-top: 1px solid var(--omni-border);
}
textarea {
  flex: 1;
  resize: none;
  border: 1px solid var(--omni-border);
  border-radius: 12px;
  padding: 9px 12px;
  font: inherit;
  font-size: 14px;
  color: var(--omni-text);
  background: var(--omni-bg);
  outline: none;
  max-height: 120px;
}
textarea:focus { border-color: var(--omni-accent); }
.send { background: var(--omni-accent); color: #fff; width: 38px; height: 38px; border-radius: 12px; display: grid; place-items: center; padding: 0; }
.send:hover { filter: brightness(0.95); background: var(--omni-accent); }

footer { text-align: center; font-size: 11px; color: var(--omni-muted); padding: 0 0 10px; }
footer a { color: inherit; font-weight: 600; text-decoration: none; }
`
