document.addEventListener('DOMContentLoaded', () => {
    if (typeof WOW === 'function') {
        new WOW().init();
    }

    document.getElementById('scrollIcon')?.addEventListener('click', () => {
        document.getElementById('targetSection')?.scrollIntoView({ behavior: 'smooth' });
    });
}, { once: true });
