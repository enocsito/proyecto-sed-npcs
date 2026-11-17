for (const form of document.querySelectorAll('[data-confirm]')) {
    form.addEventListener('submit', event => {
        if (!window.confirm(form.dataset.confirm)) event.preventDefault();
    });
}

const builder = document.querySelector('#builder-form');
if (builder) {
    const parts = builder.querySelectorAll('select[data-part]');
    const output = builder.querySelector('#builder-total');
    const currency = new Intl.NumberFormat('en-US', {style: 'currency', currency: 'USD'});
    function recalculate() {
        let cents = 0;
        for (const part of parts) {
            cents += Math.round(Number(part.selectedOptions[0]?.dataset.price || 0) * 100);
        }
        output.value = currency.format(cents / 100);
    }
    builder.addEventListener('change', recalculate);
    recalculate();
}

const confirmPassword = document.querySelector('#confirmPassword');
if (confirmPassword) {
    const password = document.querySelector('#password');
    function validateConfirmation() {
        confirmPassword.setCustomValidity(confirmPassword.value && confirmPassword.value !== password.value
            ? 'Las contraseñas no coinciden.' : '');
    }
    password.addEventListener('input', validateConfirmation);
    confirmPassword.addEventListener('input', validateConfirmation);
}

for (const picture of document.querySelectorAll('[data-image-fallback]')) {
    function showAvailableImage() {
        const fallback = picture.dataset.imageFallback;
        if (!fallback || picture.getAttribute('src') === fallback) {
            picture.hidden = true;
            return;
        }
        const media = picture.closest('.product-media');
        picture.alt = '';
        picture.src = fallback;
        media.querySelector('[data-image-credit]')?.setAttribute('hidden', '');
        media.querySelector('[data-image-note]')?.removeAttribute('hidden');
    }
    picture.addEventListener('error', showAvailableImage);
    if (picture.complete && picture.naturalWidth === 0) showAvailableImage();
}

const menu = document.querySelector('.custom-navbar details');
menu.addEventListener('keydown', event => {
    if (event.key === 'Escape' && menu.open) {
        menu.open = false;
        menu.querySelector('summary').focus();
    }
});

const printInvoice = document.querySelector('[data-print]');
if (printInvoice) {
    printInvoice.hidden = false;
    printInvoice.addEventListener('click', () => window.print());
}
