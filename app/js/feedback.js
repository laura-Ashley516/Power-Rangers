// "Give feedback" (Dec 3 2026, public version).
//
// The planner has no server, so feedback goes through a free online form that the team owns (FEEDBACK_URL in
// config.js). This window first says what is sent: only what the person writes in the form, plus the version,
// the kind of device and the language. Never the planner itself. The person picks what it is about; the form
// opens in a new tab with those few details filled in for them.

import { APP_VERSION, FEEDBACK_URL } from './config.js';
import { t, getLang, deviceKind } from './i18n.js';
import { $, showPanelModal, closeModal, toast } from './ui-kit.js';

const KINDS = [
  ['problem', 'Something does not work', 'Tell us what you did and what happened.'],
  ['idea', 'An idea', 'Something that would make the planner easier for you.'],
  ['like', 'Something I like', 'What works well for you, so we keep it.'],
];

export function feedbackLink(kind) {
  if (!FEEDBACK_URL) return '';
  const p = new URLSearchParams({ type: kind, version: APP_VERSION, device: deviceKind(), lang: getLang() });
  return FEEDBACK_URL + (FEEDBACK_URL.includes('?') ? '&' : '?') + p.toString();
}

export function openFeedback() {
  const modal = showPanelModal(t('Tell us what you think'), `
    <p>${t('What is it about?')}</p>
    <div class="feedback-kinds">${KINDS.map(([k, title, sub]) => `<button type="button" class="setup-opt feedback-kind" data-kind="${k}"><strong>${t(title)}</strong><small>${t(sub)}</small></button>`).join('')}</div>
    <p class="muted feedback-privacy">${t('A short form opens in a new page. It sends only what you write there, plus the planner’s version and the kind of device. Your planner is never sent. Please do not write health details or names.')}</p>
    <div class="modal-actions"><button type="button" id="feedbackClose">${t('Close')}</button></div>`);
  $('feedbackClose').onclick = closeModal;
  modal.querySelectorAll('[data-kind]').forEach((b) => {
    b.onclick = () => {
      const url = feedbackLink(b.dataset.kind);
      if (!url) { toast(t('The feedback form is not ready yet. Thank you for trying!')); return; }
      // A real link opening a new page (window.open with "noopener" always returns nothing, so the old "blocked?"
      // test sent the planner itself to the form too). The planner stays where it was.
      const link = document.createElement('a');
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      document.body.append(link);
      link.click();
      link.remove();
      closeModal();
    };
  });
  modal.querySelector('[data-kind]')?.focus();
}
