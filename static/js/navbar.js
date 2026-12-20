document.addEventListener('DOMContentLoaded', function () {
    const header = document.querySelector('.site-header');
    const burger = document.querySelector('.burger-menu');
    const navMenu = document.querySelector('.nav-menu');
    const backdrop = document.querySelector('.mobile-menu-backdrop');

    if (!header || !burger || !navMenu || !backdrop) return;

    const mobileQuery = window.matchMedia('(max-width: 768px)');
    let isOpen = false;
    let focusFrame = null;

    function setMenuOpen(open, { returnFocus = false } = {}) {
        if (!mobileQuery.matches && open) return;

        isOpen = open;
        if (focusFrame !== null) {
            cancelAnimationFrame(focusFrame);
            focusFrame = null;
        }
        header.classList.toggle('menu-open', open);
        document.body.classList.toggle('mobile-menu-open', open);
        burger.setAttribute('aria-expanded', String(open));
        burger.setAttribute('aria-label', open ? 'Закрыть меню' : 'Открыть меню');
        navMenu.setAttribute('aria-hidden', String(!open && mobileQuery.matches));
        navMenu.inert = !open && mobileQuery.matches;
        backdrop.setAttribute('aria-hidden', String(!open));
        backdrop.tabIndex = open ? 0 : -1;

        if (open) {
            focusFrame = requestAnimationFrame(() => {
                focusFrame = null;
                if (isOpen && mobileQuery.matches && !navMenu.inert) {
                    navMenu.querySelector('a[href]')?.focus();
                }
            });
        } else if (returnFocus) {
            burger.focus();
        }
    }

    burger.addEventListener('click', () => setMenuOpen(!isOpen, { returnFocus: isOpen }));
    backdrop.addEventListener('click', () => setMenuOpen(false));

    navMenu.addEventListener('click', event => {
        if (event.target.closest('a')) setMenuOpen(false);
    });

    document.addEventListener('keydown', event => {
        if (!isOpen) return;

        if (event.key === 'Escape') {
            event.preventDefault();
            setMenuOpen(false, { returnFocus: true });
            return;
        }

        if (event.key !== 'Tab') return;
        const focusable = Array.from(navMenu.querySelectorAll('a[href]'));
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];

        if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
        }
    });

    mobileQuery.addEventListener('change', event => {
        setMenuOpen(false);
        if (!event.matches) {
            navMenu.removeAttribute('aria-hidden');
            navMenu.inert = false;
        }
    });

    if (mobileQuery.matches) {
        navMenu.setAttribute('aria-hidden', 'true');
        navMenu.inert = true;
    }
});
