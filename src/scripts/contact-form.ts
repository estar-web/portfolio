// お問い合わせフォームをサーバーの PHP（public/contact/send.php）へ送信し、完了したら送信完了ページへ移動する
// （JavaScript が動かない環境では、フォームの通常の送信で PHP が送信完了ページへ移動させる）
const form = document.querySelector<HTMLFormElement>('#js-contact-form');
const statusArea = document.querySelector<HTMLElement>('#js-contact-status');
const submitButton = form?.querySelector<HTMLInputElement>('[type="submit"]');

const showStatus = (message: string) => {
  if (statusArea) statusArea.textContent = message;
};

form?.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!form.reportValidity()) return;

  showStatus('');
  if (submitButton) submitButton.disabled = true;

  try {
    const response = await fetch(form.action, {
      method: 'POST',
      body: new FormData(form),
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    window.location.href = '/contact/thanks/';
  } catch {
    showStatus('送信に失敗しました。時間をおいて再度お試しいただくか、LINE からご連絡ください。');
    if (submitButton) submitButton.disabled = false;
  }
});
