/**
 * @file TerminalView.js
 * @brief Shared serial terminal log view and clickable AT command cheatsheet.
 */

export class TerminalView {
  /**
   * @param {Object} options
   * @param {HTMLElement|null} options.logsEl
   * @param {HTMLFormElement|null} options.formEl
   * @param {HTMLInputElement|null} options.inputEl
   * @param {HTMLButtonElement|null} options.sendBtn
   * @param {HTMLButtonElement|null} options.clearBtn
   * @param {HTMLElement|null} options.helperListEl
   * @param {number} [options.maxLines=500]
   * @param {boolean} [options.showTimestamps=true]
   * @param {Function} [options.onSend] Callback `(commandText)`.
   */
  constructor({
    logsEl,
    formEl,
    inputEl,
    sendBtn,
    clearBtn,
    helperListEl,
    maxLines = 500,
    showTimestamps = true,
    onSend
  }) {
    this.logsEl = logsEl;
    this.formEl = formEl;
    this.inputEl = inputEl;
    this.sendBtn = sendBtn;
    this.clearBtn = clearBtn;
    this.helperListEl = helperListEl;
    this.maxLines = maxLines;
    this.showTimestamps = showTimestamps;
    this.onSend = onSend;

    this.bindEvents();
  }

  /**
   * @private
   */
  bindEvents() {
    this.formEl?.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!this.inputEl) return;
      const command = this.inputEl.value.trim();
      if (!command) return;
      this.onSend?.(command);
      this.inputEl.value = '';
    });

    this.clearBtn?.addEventListener('click', () => this.clear());
  }

  /**
   * Appends a line safely to the terminal viewport.
   * @param {string} message
   * @param {'cmd-out'|'cmd-in'|'sys-out'|'sys-err'} [type='cmd-out']
   */
  log(message, type = 'cmd-out') {
    if (!this.logsEl) return;

    const line = document.createElement('div');
    line.className = type;
    line.textContent = this.showTimestamps
      ? `[${new Date().toLocaleTimeString()}] ${message}`
      : message;
    this.logsEl.appendChild(line);

    while (this.logsEl.children.length > this.maxLines) {
      this.logsEl.removeChild(this.logsEl.firstChild);
    }
    this.logsEl.scrollTop = this.logsEl.scrollHeight;
  }

  /**
   * Clears all lines from the terminal viewport.
   */
  clear() {
    if (this.logsEl) {
      this.logsEl.innerHTML = '';
    }
  }

  /**
   * Enables or disables command input controls.
   * @param {boolean} enabled
   */
  setEnabled(enabled) {
    if (this.inputEl) this.inputEl.disabled = !enabled;
    if (this.sendBtn) this.sendBtn.disabled = !enabled;
  }

  /**
   * Renders accessible button items for the AT command cheatsheet.
   * @param {Array<{cmd: string, descKey: string}>} commands
   * @param {Function} translateFn
   */
  renderHelperCommands(commands, translateFn) {
    if (!this.helperListEl) return;
    this.helperListEl.innerHTML = '';

    commands.forEach(({ cmd, descKey }) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'at-helper-item';

      const cmdSpan = document.createElement('span');
      cmdSpan.className = 'at-helper-cmd';
      cmdSpan.textContent = cmd;

      const descSpan = document.createElement('span');
      descSpan.className = 'at-helper-desc';
      descSpan.textContent = translateFn(descKey);

      btn.appendChild(cmdSpan);
      btn.appendChild(descSpan);

      btn.addEventListener('click', () => {
        if (this.inputEl) {
          this.inputEl.value = cmd;
          this.inputEl.focus();
        }
      });

      this.helperListEl.appendChild(btn);
    });
  }
}
