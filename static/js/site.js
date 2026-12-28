document.addEventListener('DOMContentLoaded', () => {
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const staggerTargets = document.querySelectorAll(
        '.news-grid > .news-card, .admission-steps > .admission-step, .calendar-event-list > .calendar-event-card, .graduates-grid > .graduate-card, .professor-card-grid > .professor-card, .achievements-content .achievement-section'
    );
    staggerTargets.forEach((item, index) => {
        item.setAttribute('data-site-reveal', '');
        item.style.setProperty('--reveal-delay', (index % 6) * 52 + 'ms');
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

        // Keep scroll reveals reliable when an element enters the viewport after
        // layout changes (for example, calendar filtering or responsive reflow).
        let revealCheckScheduled = false;
        const revealVisibleItems = () => {
            revealCheckScheduled = false;
            const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
            revealItems.forEach((item) => {
                if (item.classList.contains('is-revealed')) return;
                const rect = item.getBoundingClientRect();
                if (rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < viewportHeight) {
                    item.classList.add('is-revealed');
                    revealObserver.unobserve(item);
                }
            });
        };
        const scheduleRevealCheck = () => {
            if (revealCheckScheduled) return;
            revealCheckScheduled = true;
            window.requestAnimationFrame(revealVisibleItems);
        };
        window.addEventListener('scroll', scheduleRevealCheck, { passive: true });
        window.addEventListener('resize', scheduleRevealCheck, { passive: true });
        scheduleRevealCheck();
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
