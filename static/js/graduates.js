function filterGraduates(year, trigger) {
        const cards = document.querySelectorAll('.graduate-card');
        const buttons = document.querySelectorAll('.filter-btn-1');
        buttons.forEach(btn => btn.classList.remove('active'));
        if (trigger) trigger.classList.add('active');
        cards.forEach(card => {
            if (year === 'all' || card.dataset.year === year) {
                card.style.display = 'block';
            } else {
                card.style.display = 'none';
            }
        });
    }
    document.querySelectorAll('.filter-btn-1[data-filter-year]').forEach(button => {
        button.addEventListener('click', () => filterGraduates(button.dataset.filterYear, button));
    });

    document.querySelectorAll(".read-more-link[data-graduate-name]").forEach(button => {
        button.addEventListener("click", () => {
            const data = button.dataset;
            openModal(
                data.graduateName, data.graduateGroup, data.graduateYear,
                data.graduateSpecialization, data.graduateDescription, data.graduatePhoto,
                data.graduateStatus, data.graduateVkr, data.graduateSupervisor,
                data.graduateSkills, data.graduateAchievements, data.graduateWork,
                data.graduateContacts,
            );
        });
    });

    let graduateModalReturnFocus = null;

    function openModal(name, group, year, spec, desc, photo, status, vkr, supervisor, skills, achievements, work, contacts) {
        const modal = document.getElementById('graduateModal');
        const infoSide = document.querySelector('.modal-info-side');
        const isValid = (val) => val && val !== '' && val !== 'None' && val !== 'undefined';
        graduateModalReturnFocus = document.activeElement;
        document.getElementById('modalName').innerText = name;
        const meta = document.getElementById('modalMeta');
        const groupIcon = document.createElement('i');
        groupIcon.className = 'fas fa-users';
        const yearIcon = document.createElement('i');
        yearIcon.className = 'fas fa-calendar-alt';
        meta.replaceChildren(
            groupIcon,
            document.createTextNode(` ${group}   `),
            yearIcon,
            document.createTextNode(` ${year}`)
        );
        document.getElementById('modalSpec').innerText = spec;
        document.getElementById('modalDesc').innerText = isValid(desc) ? desc : "Биография выпускника скоро будет дополнена.";
        const statusEl = document.getElementById('modalStatus');
        if (statusEl) {
            if (isValid(status)) {
                const statusIcon = document.createElement('i');
                statusIcon.className = 'fas fa-graduation-cap';
                statusEl.replaceChildren(
                    statusIcon,
                    document.createTextNode(` ${status}`)
                );
                statusEl.style.display = 'inline-flex';
            } else {
                statusEl.style.display = 'none';
            }
        }
        const img = document.getElementById('modalPhoto');
        const placeholder = document.getElementById('modalPhotoPlaceholder');
        if (img && placeholder) {
            if (isValid(photo)) {
                img.src = photo;
                img.style.display = 'block';
                placeholder.style.display = 'none';
            } else {
                img.style.display = 'none';
                placeholder.style.display = 'flex';
            }
        }
        const setField = (id, value, boxId, isHTML = false) => {
            const field = document.getElementById(id);
            const box = document.getElementById(boxId);
            if (field && box) {
                if (isValid(value)) {
                    if (isHTML) {
                        field.innerHTML = value;
                    } else {
                        field.innerText = value;
                    }
                    box.style.display = 'block';
                } else {
                    box.style.display = 'none';
                }
            }
        };
        setField('modalVkr', vkr, 'boxVkr');
        setField('modalSupervisor', supervisor, 'boxSupervisor');
        setField('modalWork', work, 'boxWork');
        setField('modalAchievements', achievements, 'boxAchievements');
        setField('modalContacts', contacts, 'boxContacts', true);
        const skillsContainer = document.getElementById('modalSkills');
        const boxSkills = document.getElementById('boxSkills');
        if (skillsContainer && boxSkills) {
            if (isValid(skills)) {
                skillsContainer.replaceChildren();
                skills.split(',').forEach(s => {
                    const cleanSkill = s.trim();
                    if (cleanSkill) {
                        const span = document.createElement('span');
                        span.className = 'skill-tag-v2';
                        span.innerText = cleanSkill;
                        skillsContainer.appendChild(span);
                    }
                });
                boxSkills.style.display = 'block';
            } else {
                boxSkills.style.display = 'none';
            }
        }
        modal.classList.add('active');
        document.documentElement.classList.add('graduate-modal-open');
        document.body.classList.add('graduate-modal-open');
        modal.querySelector('.modal-close')?.focus();
        if (infoSide) infoSide.scrollTop = 0;
    }
    function closeModal() {
        const modal = document.getElementById('graduateModal');
        if (!modal.classList.contains('active')) return;
        modal.classList.remove('active');
        document.documentElement.classList.remove('graduate-modal-open');
        document.body.classList.remove('graduate-modal-open');
        if (graduateModalReturnFocus && typeof graduateModalReturnFocus.focus === 'function') {
            graduateModalReturnFocus.focus();
        }
    }
    document.addEventListener('keydown', function(e) {
        const modal = document.getElementById('graduateModal');
        if (!modal.classList.contains('active')) return;
        if (e.key === 'Escape') {
            e.preventDefault();
            closeModal();
            return;
        }
        if (e.key !== 'Tab') return;
        const focusable = [...modal.querySelectorAll('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')]
            .filter(element => element.getClientRects().length > 0);
        if (!focusable.length) {
            e.preventDefault();
            return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && (document.activeElement === first || !modal.contains(document.activeElement))) {
            e.preventDefault();
            last.focus();
        } else if (!e.shiftKey && (document.activeElement === last || !modal.contains(document.activeElement))) {
            e.preventDefault();
            first.focus();
        }
    });
    const graduateModal = document.getElementById('graduateModal');
    graduateModal?.addEventListener('click', event => {
        if (event.target === graduateModal) closeModal();
    });
    graduateModal?.querySelector('[data-graduate-action="close"]')
        ?.addEventListener('click', closeModal);
