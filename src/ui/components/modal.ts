import { escapeHtml } from '@/core/utils/format';
import { showToast } from './toast';

export interface ModalFieldConfig {
  label: string;
  type?: string;
  value?: string;
  placeholder?: string;
}

export type ModalField = string | [label: string, inputType: string] | ModalFieldConfig;

export interface AskModalOptions {
  ok?: string;
  note?: string;
  extra?: string;
}

function normalizeField(field: ModalField): ModalFieldConfig {
  if (typeof field === 'string') return { label: field, type: 'password' };
  if (Array.isArray(field)) return { label: field[0], type: field[1] };
  return { type: 'text', ...field };
}

export function askModal(
  title: string,
  fields: ModalField[],
  options: AskModalOptions = {}
): Promise<string[] | 'erase' | null> {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    const fieldsHtml = fields
      .map((rawField, index) => {
        const f = normalizeField(rawField);
        return `<label>${escapeHtml(f.label)}</label><input type="${escapeHtml(f.type ?? 'text')}" value="${escapeHtml(f.value ?? '')}" placeholder="${escapeHtml(f.placeholder ?? '')}" autocomplete="off" id="q${index}">`;
      })
      .join('');

    dialog.innerHTML = `
      <h2>${escapeHtml(title)}</h2>
      ${options.note ? `<p class="k" style="margin-bottom:10px">${escapeHtml(options.note)}</p>` : ''}
      ${fieldsHtml}
      <div style="display:flex;gap:8px;margin-top:6px">
        <button type="button" class="b g" style="flex:1" data-r="x">Cancel</button>
        <button type="button" class="b" style="flex:1" data-r="ok">${escapeHtml(options.ok ?? 'Confirm')}</button>
      </div>
      ${options.extra ?? ''}
    `;

    dialog.addEventListener('click', (e) => {
      const target = (e.target as HTMLElement).closest<HTMLElement>('[data-r]');
      if (target) dialog.close(target.dataset.r);
    });

    dialog.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') {
        dialog.close('ok');
      }
    });

    dialog.addEventListener('close', () => {
      const rv = dialog.returnValue;
      const value =
        rv === 'ok'
          ? fields.map((_, i) => dialog.querySelector<HTMLInputElement>(`#q${i}`)?.value ?? '')
          : rv === 'erase'
            ? 'erase'
            : null;
      dialog.remove();
      resolve(value);
    });

    document.body.appendChild(dialog);
    dialog.showModal();
    dialog.querySelector('input')?.focus();
  });
}

export function showRecoveryDialog(code: string): void {
  const dialog = document.createElement('dialog');
  dialog.innerHTML = `
    <h2>Save your recovery key</h2>
    <p class="k" style="margin-bottom:10px">This key resets a forgotten password. It is shown only once. Keep it somewhere safe and private.</p>
    <div class="card" style="text-align:center;font-weight:700;font-size:18px;letter-spacing:1px;overflow-wrap:anywhere;user-select:all">${escapeHtml(code)}</div>
    <div class="stack">
      <button type="button" class="b g" data-r="dl">Download as text file</button>
      <button type="button" class="b" data-r="ok">I have saved it</button>
    </div>
  `;

  dialog.addEventListener('cancel', (e) => e.preventDefault());
  dialog.addEventListener('click', (e) => {
    const target = (e.target as HTMLElement).closest<HTMLElement>('[data-r]');
    if (!target) return;
    if (target.dataset.r === 'dl') {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(
        new Blob([`Restaurant Ledger recovery key\n${code}\nKeep this private.\n`], {
          type: 'text/plain',
        })
      );
      link.download = 'ledger-recovery-key.txt';
      link.click();
    } else {
      dialog.close();
      dialog.remove();
      showToast('Vault created. Unlock to continue.');
    }
  });

  document.body.appendChild(dialog);
  dialog.showModal();
}
