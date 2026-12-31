function createOtpInput(container, options = {}) {
  const length = options.length || 6;
  const onChange = options.onChange || (() => {});
  const onComplete = options.onComplete || (() => {});
  const validate = options.validate || null;

  container.innerHTML = '';

  const row = document.createElement('div');
  row.className = 'otp-row';
  row.setAttribute('role', 'group');
  row.setAttribute('aria-label', 'One-time verification code');

  const status = document.createElement('div');
  status.className = 'otp-status';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');

  const cells = [];

  function syncFilled() {
    cells.forEach((c) => c.classList.toggle('is-filled', c.value.length > 0));
  }

  function getValue() {
    return cells.map((c) => c.value).join('');
  }

  function clearState() {
    row.classList.remove('is-success', 'is-error', 'is-shaking');
    status.classList.remove('is-success', 'is-error');
    status.textContent = '';
    cells.forEach((c) => {
      c.readOnly = false;
    });
  }

  function setError(message = 'Invalid code, try again') {
    row.classList.remove('is-success', 'is-shaking');
    void row.offsetWidth;
    row.classList.add('is-error', 'is-shaking');
    status.classList.remove('is-success');
    status.classList.add('is-error');
    status.textContent = message;
  }

  function setSuccess(message = 'Verified') {
    row.classList.remove('is-error', 'is-shaking');
    row.classList.add('is-success');
    status.classList.remove('is-error');
    status.classList.add('is-success');
    status.textContent = message;
    cells.forEach((c) => {
      c.readOnly = true;
    });
  }

  async function checkComplete() {
    const code = getValue();
    onChange(code);
    if (code.length === length) {
      if (validate) {
        const ok = await validate(code);
        if (ok) {
          setSuccess('Verified');
          onComplete(code);
        } else {
          setError('Invalid code, try again');
        }
      } else {
        onComplete(code);
      }
    }
  }

  function distributePaste(text, startIdx) {
    if (row.classList.contains('is-success')) return;
    const digits = String(text || '').replace(/\D/g, '').slice(0, length);
    if (!digits) return;
    clearState();
    let idx = startIdx;
    for (const ch of digits) {
      if (idx >= length) break;
      cells[idx].value = ch;
      idx++;
    }
    syncFilled();
    const nextIdx = Math.min(idx, length - 1);
    cells[nextIdx].focus();
    checkComplete();
  }

  for (let i = 0; i < length; i++) {
    const input = document.createElement('input');
    input.type = 'text';
    input.inputMode = 'numeric';
    input.maxLength = 1;
    input.autocomplete = 'one-time-code';
    input.className = 'otp-cell';
    input.setAttribute('aria-label', `Digit ${i + 1}`);

    input.addEventListener('focus', () => {
      input.select();
    });

    input.addEventListener('input', () => {
      if (input.readOnly) return;
      const digit = input.value.replace(/\D/g, '').slice(0, 1);
      input.value = digit;
      clearState();
      syncFilled();
      if (digit) {
        const nextEmpty = cells.findIndex((c, idx) => idx > i && !c.value);
        if (nextEmpty !== -1) {
          cells[nextEmpty].focus();
        } else if (i + 1 < length) {
          cells[i + 1].focus();
        }
      }
      checkComplete();
    });

    input.addEventListener('keydown', (e) => {
      if (input.readOnly && e.key !== 'Tab') {
        e.preventDefault();
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (i > 0) cells[i - 1].focus();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (i < length - 1) cells[i + 1].focus();
      } else if (e.key === 'Home') {
        e.preventDefault();
        cells[0].focus();
      } else if (e.key === 'End') {
        e.preventDefault();
        let lastFilled = -1;
        for (let k = length - 1; k >= 0; k--) {
          if (cells[k].value) {
            lastFilled = k;
            break;
          }
        }
        cells[lastFilled === -1 ? 0 : lastFilled].focus();
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        clearState();
        if (input.value) {
          input.value = '';
          syncFilled();
          onChange(getValue());
        } else if (i > 0) {
          cells[i - 1].value = '';
          syncFilled();
          cells[i - 1].focus();
          onChange(getValue());
        }
      } else if (e.key === 'Delete') {
        e.preventDefault();
        clearState();
        input.value = '';
        syncFilled();
        onChange(getValue());
      } else if (/^\d$/.test(e.key) && input.value === e.key) {
        // Re-typing the same digit still advances forward
        e.preventDefault();
        clearState();
        input.value = e.key;
        syncFilled();
        if (i + 1 < length) cells[i + 1].focus();
        checkComplete();
      }
    });

    input.addEventListener('paste', (e) => {
      e.preventDefault();
      const text = (e.clipboardData || window.clipboardData).getData('text');
      distributePaste(text, i);
    });

    cells.push(input);
    row.appendChild(input);
  }

  row.addEventListener('paste', (e) => {
    if (e.target === row) {
      e.preventDefault();
      const text = (e.clipboardData || window.clipboardData).getData('text');
      distributePaste(text, 0);
    }
  });

  container.appendChild(row);
  container.appendChild(status);

  return {
    getValue,
    setValue(str) {
      clearState();
      const digits = String(str || '').replace(/\D/g, '').slice(0, length);
      cells.forEach((c, idx) => {
        c.value = digits[idx] || '';
      });
      syncFilled();
      onChange(getValue());
    },
    clear() {
      clearState();
      cells.forEach((c) => {
        c.value = '';
      });
      syncFilled();
      cells[0].focus();
      onChange('');
    },
    focus() {
      cells[0].focus();
    },
    setError,
    setSuccess,
    reset() {
      clearState();
      cells.forEach((c) => {
        c.value = '';
      });
      syncFilled();
      cells[0].focus();
    }
  };
}
