document.addEventListener('DOMContentLoaded', () => {
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const staggerTargets = document.querySelectorAll(
        '.news-grid > .news-card, .admission-steps > .admission-step, .calendar-event-list > .calendar-event-card, .graduates-grid > .graduate-card, .professor-card-grid > .professor-card, .achievements-content .achievement-section'
    );
    staggerTargets.forEach((item, index) => {
        item.setAttribute('data-site-reveal', '');
        item.style.setProperty('--reveal-delay', (index % 6) * 65 + 'ms');
    });
    const revealItems = document.querySelectorAll('[data-site-reveal]');

    if (!reduceMotion && 'IntersectionObserver' in window && revealItems.length) {
        document.documentElement.classList.add('site-motion-ready');
        const revealObserver = new IntersectionObserver((entries, observer) => {
            entries.forEach((entry) => {
                if (!entry.isIntersecting) return;
                entry.target.classList.add('is-revealed');
                observer.unobserve(entry.target);
            });
        }, { root: null, rootMargin: '0px 0px -7% 0px', threshold: 0.08 });
        revealItems.forEach((item) => revealObserver.observe(item));
    } else {
        revealItems.forEach((item) => item.classList.add('is-revealed'));
    }

    document.getElementById('scrollIcon')?.addEventListener('click', () => {
        document.getElementById('targetSection')?.scrollIntoView({
            behavior: reduceMotion ? 'auto' : 'smooth',
            block: 'start',
        });
    });
}, { once: true });
