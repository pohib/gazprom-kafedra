(() => {
        const slider = document.querySelector('.snap');
        if (!slider) return;

        let intervalId = null;
        const slideElements = () => Array.from(slider.children)
            .filter(element => element.matches('[data-carousel-slide]'));

        function autoSlide() {
            const slides = slideElements();
            if (slides.length < 2 || !slider.clientWidth) return;

            const activeIndex = Math.min(
                slides.length - 1,
                Math.max(0, Math.round(slider.scrollLeft / slider.clientWidth))
            );
            const nextIndex = activeIndex === slides.length - 1 ? 0 : activeIndex + 1;
            slider.scrollTo({
                left: nextIndex * slider.clientWidth,
                behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
                    ? 'auto'
                    : 'smooth'
            });
        }

        function stopAutoSlide() {
            if (intervalId !== null) {
                window.clearInterval(intervalId);
                intervalId = null;
            }
        }

        function startAutoSlide() {
            stopAutoSlide();
            if (slideElements().length < 2 || document.hidden) return;
            intervalId = window.setInterval(autoSlide, 7000);
        }

        window.stopAutoSlide = stopAutoSlide;
        window.startAutoSlide = startAutoSlide;

        slider.addEventListener('mouseenter', stopAutoSlide);
        slider.addEventListener('mouseleave', startAutoSlide);
        slider.addEventListener('focusin', stopAutoSlide);
        slider.addEventListener('focusout', startAutoSlide);
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) stopAutoSlide();
            else startAutoSlide();
        });

        // Alpine renders x-for slides after deferred script loading.
        // Wait for its initial render before starting the timer.
        document.addEventListener('alpine:initialized', startAutoSlide, { once: true });
        window.addEventListener('load', startAutoSlide, { once: true });
    })();

    let currentImageIndex = 0;
    const images = document.querySelectorAll('.mobile-gallery img');

    function openPreview(img) {
        const previewImage = document.getElementById('previewImage');
        const previewModal = document.getElementById('previewModal');
        if (!previewImage || !previewModal || !img) return;

        previewImage.src = img.src;
        currentImageIndex = Array.from(images).indexOf(img);
        previewModal.classList.remove('hidden');
        document.body.classList.add('no-scroll');
        document.addEventListener('keydown', keyHandler);
        document.getElementById('location-block')?.classList.add('hidden');
        document.getElementById('places-block')?.classList.add('hidden');
    }

    function closePreview() {
        document.getElementById('previewModal')?.classList.add('hidden');
        document.removeEventListener('keydown', keyHandler);
        document.body.classList.remove('no-scroll');
        document.getElementById('location-block')?.classList.remove('hidden');
        document.getElementById('places-block')?.classList.remove('hidden');
    }

    function keyHandler(event) {
        const previewImage = document.getElementById('previewImage');
        if (!previewImage || !images.length) return;

        if (event.key === 'Escape') {
            closePreview();
        } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            const direction = event.key === 'ArrowRight' ? 1 : -1;
            currentImageIndex = (currentImageIndex + direction + images.length) % images.length;
            previewImage.src = images[currentImageIndex].src;
        }
    }

    document.getElementById('scrollIcon')?.addEventListener('click', () => {
        document.getElementById('targetSection')?.scrollIntoView({ behavior: 'smooth' });
    });


document.querySelectorAll("[data-preview-image]").forEach(image => {
    image.addEventListener("click", () => openPreview(image));
});
const previewOverlay = document.getElementById("previewModal");
previewOverlay?.addEventListener("click", event => {
    if (event.target === previewOverlay) closePreview();
});
previewOverlay?.querySelector("[data-preview-close]")?.addEventListener("click", closePreview);
