document.addEventListener('DOMContentLoaded', function () {
    const burgerMenu = document.querySelector('.burger-menu');
    const navMenu = document.querySelector('.nav-menu');

    if (!burgerMenu || !navMenu) {
        return;
    }

    function setMenuOpen(isOpen) {
        navMenu.classList.toggle('open', isOpen);
        burgerMenu.setAttribute('aria-expanded', String(isOpen));
        burgerMenu.setAttribute('aria-label', isOpen ? 'Закрыть меню' : 'Открыть меню');
    }

    burgerMenu.addEventListener('click', function () {
        setMenuOpen(!navMenu.classList.contains('open'));
    });

    navMenu.addEventListener('click', function (event) {
        if (event.target.closest('a')) {
            setMenuOpen(false);
        }
    });

    document.addEventListener('keydown', function (event) {
        if (event.key === 'Escape' && navMenu.classList.contains('open')) {
            setMenuOpen(false);
            burgerMenu.focus();
        }
    });

    document.addEventListener('click', function (event) {
        if (!navMenu.contains(event.target) && !burgerMenu.contains(event.target)) {
            setMenuOpen(false);
        }
    });
});
