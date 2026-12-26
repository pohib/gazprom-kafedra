let currentPostIndex = 0;
let currentFullImageIndex = 0;
let modalReturnFocus = null;
let imageReturnFocus = null;
const postsDataElement = document.getElementById("news-posts-data");
const postsData = JSON.parse(postsDataElement?.textContent || "[]");

function openModal(index) {
    const post = postsData[index];
    if (!post) return;
    currentPostIndex = index;
    modalReturnFocus = document.activeElement;
    modalReturnFocus?.setAttribute('aria-expanded', 'true');

    const modal = document.getElementById('modal');
    modal.setAttribute('aria-hidden', 'false');
    const imagesContainer = document.getElementById('modal-images');
    const validImages = post.images.filter(src => typeof src === 'string' && src.trim());

    imagesContainer.replaceChildren();
    imagesContainer.classList.toggle('is-empty', validImages.length === 0);
    imagesContainer.classList.toggle('is-single', validImages.length === 1);
    validImages.forEach((src, idx) => {
        const imageButton = document.createElement('button');
        imageButton.type = 'button';
        imageButton.className = 'news-modal-gallery-item';
        imageButton.setAttribute('aria-label', `Открыть фотографию ${idx + 1}`);
        imageButton.setAttribute('aria-haspopup', 'dialog');
        imageButton.setAttribute('aria-expanded', 'false');

        const img = document.createElement('img');
        img.src = src;
        img.alt = `Фотография публикации ${idx + 1}`;
        img.loading = 'lazy';
        img.decoding = 'async';
        imageButton.appendChild(img);
        imageButton.addEventListener('click', () => openFullImage(src, idx));
        imagesContainer.appendChild(imageButton);
    });

    document.getElementById('modal-title').textContent = post.title;
    document.getElementById('modal-body').textContent = post.body;
    document.getElementById('modal-views').textContent = post.views;
    const postTimestamp = Number(post.date);
    document.getElementById('modal-date').textContent =
        post.date == null || !Number.isFinite(postTimestamp)
            ? ''
            : new Date(postTimestamp * 1000).toLocaleDateString('ru-RU');

    modal.classList.remove('hidden');
    document.documentElement.classList.add('news-modal-open');
    document.body.classList.add('no-scroll', 'news-modal-open');
    modal.querySelector('.news-modal-close').focus();
}

function closeModal() {
    const modal = document.getElementById('modal');
    modal.classList.add('hidden');
    modal.setAttribute('aria-hidden', 'true');
    document.documentElement.classList.remove('news-modal-open', 'news-image-viewer-open');
    document.body.classList.remove('no-scroll', 'news-modal-open', 'news-image-viewer-open');
    const returnFocus = modalReturnFocus;
    modalReturnFocus = null;
    returnFocus?.setAttribute('aria-expanded', 'false');
    if (returnFocus?.isConnected && typeof returnFocus.focus === 'function') {
        returnFocus.focus({ preventScroll: true });
    }
}


document.querySelectorAll(".news-card[data-news-index]").forEach(card => {
    const open = () => openModal(Number(card.dataset.newsIndex));
    card.addEventListener("click", open);
    card.addEventListener("keydown", event => {
        if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            open();
        }
    });
});

document.querySelector(".news-modal-close")?.addEventListener("click", closeModal);

const fullImageModal = document.getElementById("modal-image-full");
fullImageModal.addEventListener("click", event => {
    if (event.target === fullImageModal) closeFullImage();
});
fullImageModal.querySelector('[data-news-action="previous-image"]')
    .addEventListener("click", () => changeImage(-1));
fullImageModal.querySelector('[data-news-action="next-image"]')
    .addEventListener("click", () => changeImage(1));
fullImageModal.querySelector('[data-news-action="close-image"]')
    .addEventListener("click", closeFullImage);

document.addEventListener('keydown', event => {
    const fullImageModal = document.getElementById('modal-image-full');
    const newsModal = document.getElementById('modal');
    const imageViewerOpen = !fullImageModal.classList.contains('hidden');
    const newsModalOpen = !newsModal.classList.contains('hidden');
    if (event.key === 'Tab' && (imageViewerOpen || newsModalOpen)) {
        const activeDialog = imageViewerOpen ? fullImageModal : newsModal;
        const focusable = [...activeDialog.querySelectorAll('button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])')]
            .filter(element => element.getClientRects().length > 0
                && getComputedStyle(element).visibility !== 'hidden'
                && !element.closest('[aria-hidden="true"]'));
        if (focusable.length) {
            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first.focus();
            }
        }
        return;
    }
    if (imageViewerOpen && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
        event.preventDefault();
        changeImage(event.key === 'ArrowLeft' ? -1 : 1);
        return;
    }
    if (event.key !== 'Escape') return;
    if (!fullImageModal.classList.contains('hidden')) closeFullImage();
    else if (!newsModal.classList.contains('hidden')) closeModal();
});

document.getElementById('modal').addEventListener('click', event => {
    if (event.target.id === 'modal') closeModal();
});

function openFullImage(src, index = 0) {
    const images = postsData[currentPostIndex]?.images.filter(image => image && image.trim()) || [];
    if (!images.length) return;
    currentFullImageIndex = index;
    imageReturnFocus = document.activeElement;
    imageReturnFocus?.setAttribute('aria-expanded', 'true');
    const fullImageModal = document.getElementById('modal-image-full');
    fullImageModal.setAttribute('aria-hidden', 'false');
    document.getElementById('modal').setAttribute('aria-hidden', 'true');
    const fullImage = document.getElementById('modal-image-full-img');
    fullImage.src = src;
    fullImage.alt = (postsData[currentPostIndex]?.title || 'Публикация')
        + ' — фотография ' + (index + 1);
    document.getElementById('modal-image-full').classList.remove('hidden');
    document.documentElement.classList.add('news-image-viewer-open');
    document.body.classList.add('news-image-viewer-open');
    document.querySelector('.news-full-image-close').focus();
}

function closeFullImage() {
    const fullImageModal = document.getElementById('modal-image-full');
    fullImageModal.classList.add('hidden');
    fullImageModal.setAttribute('aria-hidden', 'true');
    document.getElementById('modal').setAttribute('aria-hidden', 'false');
    document.documentElement.classList.remove('news-image-viewer-open');
    document.body.classList.remove('news-image-viewer-open');
    const returnFocus = imageReturnFocus;
    imageReturnFocus = null;
    returnFocus?.setAttribute('aria-expanded', 'false');
    if (returnFocus?.isConnected && typeof returnFocus.focus === 'function') {
        returnFocus.focus({ preventScroll: true });
    }
}

function changeImage(direction) {
    const images = postsData[currentPostIndex]?.images.filter(image => image && image.trim()) || [];
    if (!images.length) return;
    currentFullImageIndex = (currentFullImageIndex + direction + images.length) % images.length;
    const fullImage = document.getElementById('modal-image-full-img');
    fullImage.src = images[currentFullImageIndex];
    fullImage.alt = (postsData[currentPostIndex]?.title || 'Публикация')
        + ' — фотография ' + (currentFullImageIndex + 1);
}
