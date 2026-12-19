document.addEventListener('alpine:init', () => {
        Alpine.data('gallery', () => ({
            open: false,
            imageUrl: '',
        }));
    });
