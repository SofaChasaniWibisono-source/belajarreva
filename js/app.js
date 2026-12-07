import { accountStorageKey, getLocalSession, logoutLocal } from "./auth.js?v=3";

export const STORAGE_KEYS = {
	progress: "revaCpnsProgressV1",
	activeExam: "revaCpnsActiveExamV1",
	lastResult: "revaCpnsLastResultV1",
	examHistory: "revaCpnsExamHistoryV1",
	unlockCelebrated: "revaCpnsUnlockCelebratedV1",
};

const MATERIAL_FILES = ["twk", "tiu", "tkp"];
const CATEGORY_NAMES = { twk: "TWK", tiu: "TIU", tkp: "TKP" };

export function readStore(key, fallback = null) {
	try {
		const stored = localStorage.getItem(key);
		return stored === null ? fallback : JSON.parse(stored);
	} catch {
		return fallback;
	}
}

export function writeStore(key, value) {
	try {
		localStorage.setItem(key, JSON.stringify(value));
	} catch {
		return false;
	}
	return true;
}

export function getProgress() {
	const saved = readStore(accountStorageKey(STORAGE_KEYS.progress), {});
	return {
		passed: saved?.passed && typeof saved.passed === "object" ? saved.passed : {},
		attempts: saved?.attempts && typeof saved.attempts === "object" ? saved.attempts : {},
	};
}

export function escapeHtml(value = "") {
	return String(value).replace(/[&<>"']/g, (character) => ({
		"&": "&amp;",
		"<": "&lt;",
		">": "&gt;",
		'"': "&quot;",
		"'": "&#39;",
	})[character]);
}

export async function fetchJson(path) {
	const response = await fetch(path);
	if (!response.ok) throw new Error(`Tidak dapat memuat ${path} (${response.status})`);
	return response.json();
}

async function loadMaterials() {
	const entries = await Promise.all(MATERIAL_FILES.map(async (category) => [
		category,
		await fetchJson(`data/materi_${category}.json`),
	]));
	return Object.fromEntries(entries);
}

function safeLessonContent(rawHtml) {
	const parsed = new DOMParser().parseFromString(`<body>${rawHtml}</body>`, "text/html");
	const allowed = new Set(["H2", "H3", "P", "UL", "LI", "DIV"]);
	const fragment = document.createDocumentFragment();

	const appendSafe = (source, target) => {
		for (const child of source.childNodes) {
			if (child.nodeType === Node.TEXT_NODE) {
				target.append(document.createTextNode(child.textContent ?? ""));
				continue;
			}
			if (child.nodeType !== Node.ELEMENT_NODE) continue;
			if (!allowed.has(child.tagName)) {
				target.append(document.createTextNode(child.textContent ?? ""));
				continue;
			}
			const clean = document.createElement(child.tagName.toLowerCase());
			if (child.tagName === "DIV" && child.classList.contains("tips-box")) clean.className = "tips-box";
			appendSafe(child, clean);
			target.append(clean);
		}
	};

	appendSafe(parsed.body, fragment);
	return fragment;
}

function countPassed(materials, passed) {
	const total = Object.values(materials).reduce((sum, chapters) => sum + chapters.length, 0);
	const complete = Object.values(materials).flat().filter((chapter) => passed[chapter.id_bab]).length;
	return { total, complete, percent: total ? Math.round((complete / total) * 100) : 0 };
}

function nextAvailableIndex(chapters, passed) {
	const index = chapters.findIndex((chapter, chapterIndex) => (
		!passed[chapter.id_bab] && (chapterIndex === 0 || passed[chapters[chapterIndex - 1].id_bab])
	));
	return index < 0 ? Math.max(0, chapters.length - 1) : index;
}

async function initDashboard() {
	const status = document.querySelector("[data-dashboard-status]");
	try {
		const materials = await loadMaterials();
		const progress = getProgress();
		const overall = countPassed(materials, progress.passed);

		document.querySelector("[data-overall-percent]").textContent = `${overall.percent}%`;
		document.querySelector("[data-overall-count]").textContent = `${overall.complete} dari ${overall.total} bab lulus`;
		document.querySelector("[data-overall-bar]").style.width = `${overall.percent}%`;

		for (const [category, chapters] of Object.entries(materials)) {
			const card = document.querySelector(`[data-course-card="${category}"]`);
			const complete = chapters.filter((chapter) => progress.passed[chapter.id_bab]).length;
			const percent = chapters.length ? Math.round((complete / chapters.length) * 100) : 0;
			card.querySelector("[data-course-count]").textContent = `${complete} / ${chapters.length} Bab Lulus`;
			card.querySelector("[data-course-percent]").textContent = `${percent}%`;
			card.querySelector("[data-course-bar]").style.width = `${percent}%`;
			const linkIndex = nextAvailableIndex(chapters, progress.passed);
			card.querySelector("[data-course-link]").href = `belajar.html?kategori=${category}&bab=${chapters[linkIndex].id_bab}`;
		}
		const history = readStore(accountStorageKey(STORAGE_KEYS.examHistory), []);
		const historyList = document.querySelector("[data-history-list]");
		if (Array.isArray(history) && history.length) {
			historyList.innerHTML = history.slice(0, 20).map((entry, index) => {
				const dateValue = entry.endedAt ? new Date(entry.endedAt) : null;
				const date = dateValue && !Number.isNaN(dateValue.getTime())
					? new Intl.DateTimeFormat("id-ID", { dateStyle: "medium" }).format(dateValue)
					: "Tanggal tidak tersedia";
				return `<article class="history-row"><div class="history-attempt"><span class="history-index">${String(index + 1).padStart(2, "0")}</span><div><strong>Simulasi CAT</strong><span>${escapeHtml(date)}</span></div></div><strong class="history-total">${escapeHtml(entry.totalScore ?? 0)} <small>/ 550</small></strong><div class="history-subtests"><span>TWK ${escapeHtml(entry.scores?.twk ?? 0)}</span><span>TIU ${escapeHtml(entry.scores?.tiu ?? 0)}</span><span>TKP ${escapeHtml(entry.scores?.tkp ?? 0)}</span></div></article>`;
			}).join("");
		}

		const allPassed = overall.complete === overall.total;
		const action = document.querySelector("[data-simulation-action]");
		const statusLabel = document.querySelector("[data-simulation-status]");
		document.querySelector("[data-gate-progress]").textContent = `${overall.complete} dari ${overall.total} bab lulus`;
		document.querySelector("[data-gate-bar]").style.width = `${overall.percent}%`;
		action.disabled = !allPassed;
		action.setAttribute("aria-disabled", String(!allPassed));
		action.textContent = allPassed ? "Mulai simulasi CAT" : "Selesaikan semua bab";
		statusLabel.innerHTML = allPassed
			? '<span class="status-unlock" aria-hidden="true">✓</span> SIAP DIBUKA'
			: '<span class="status-lock" aria-hidden="true">●</span> TERKUNCI';
		if (allPassed) {
			document.querySelector("[data-simulation-card]").classList.add("is-unlocked");
			document.querySelector("[data-unlock-ribbon]").hidden = false;
			if (!readStore(accountStorageKey(STORAGE_KEYS.unlockCelebrated), false)) {
				document.querySelector("[data-simulation-card]").classList.add("unlock-pop");
				writeStore(accountStorageKey(STORAGE_KEYS.unlockCelebrated), true);
			}
			action.addEventListener("click", () => { window.location.href = "tryout.html"; });
		}
	} catch (error) {
		status.textContent = `Materi belum dapat dimuat. ${error.message}`;
	}
}

async function initClassroom() {
	const status = document.querySelector("[data-classroom-status]");
	const list = document.querySelector("#moduleList");
	const sidebar = document.querySelector("#moduleSidebar");
	const overlay = document.querySelector("#moduleOverlay");
	const toggle = document.querySelector("#moduleToggle");
	const closeButton = document.querySelector("#moduleClose");
	const quizArea = document.querySelector("#quizArea");
	const quizForm = document.querySelector("#chapterQuizForm");
	const quizQuestions = document.querySelector("#quizQuestions");
	const feedbackDialog = document.querySelector("#feedbackDialog");
	let materials;
	let category;
	let activeChapter;

	const progressStats = () => {
		const progress = getProgress();
		const stats = countPassed(materials, progress.passed);
		document.querySelector("[data-module-progress]").textContent = `${stats.complete} / ${stats.total} lulus`;
		document.querySelector("[data-module-percent]").textContent = `${stats.percent}%`;
		document.querySelector("[data-module-bar]").style.width = `${stats.percent}%`;
	};

	const setDrawer = (open) => {
		sidebar.classList.toggle("is-open", open);
		overlay.hidden = !open;
		toggle.setAttribute("aria-expanded", String(open));
		document.body.classList.toggle("drawer-open", open);
	};

	const isChapterUnlocked = (chapters, index, passed) => index === 0 || Boolean(passed[chapters[index - 1].id_bab]);

	const renderSidebar = () => {
		const progress = getProgress();
		list.replaceChildren();
		for (const [course, chapters] of Object.entries(materials)) {
			const group = document.createElement("section");
			group.className = `module-group module-group-${course}`;
			const heading = document.createElement("h3");
			heading.className = "module-group-title";
			heading.innerHTML = `<span>${CATEGORY_NAMES[course]}</span><small>${chapters.length} bab</small>`;
			group.append(heading);
			chapters.forEach((chapter, index) => {
				const passed = Boolean(progress.passed[chapter.id_bab]);
				const unlocked = isChapterUnlocked(chapters, index, progress.passed);
				const active = activeChapter?.id_bab === chapter.id_bab;
				const button = document.createElement("button");
				button.className = `module-item${active ? " is-active" : ""}${passed ? " is-passed" : ""}${!unlocked ? " is-locked" : ""}`;
				button.type = "button";
				button.dataset.chapterId = chapter.id_bab;
				button.dataset.category = course;
				button.disabled = !unlocked;
				button.setAttribute("aria-current", active ? "page" : "false");
				const icon = passed ? "✓" : unlocked ? "" : "▣";
				button.innerHTML = `<span class="module-state" aria-hidden="true">${icon}</span><span class="module-text"><strong>Bab ${index + 1}</strong><span>${escapeHtml(chapter.judul_bab)}</span></span><span class="module-chevron" aria-hidden="true">${active ? "•" : ""}</span>`;
				group.append(button);
			});
			list.append(group);
		}
		progressStats();
	};

	const updateLocation = () => {
		const params = new URLSearchParams({ kategori: category, bab: activeChapter.id_bab });
		history.replaceState(null, "", `${location.pathname}?${params.toString()}`);
	};

	const renderLesson = () => {
		const chapters = materials[category];
		const chapterIndex = chapters.findIndex((chapter) => chapter.id_bab === activeChapter.id_bab);
		const progress = getProgress();
		document.querySelector("[data-current-category]").textContent = CATEGORY_NAMES[category];
		document.querySelector("[data-current-title]").textContent = activeChapter.judul_bab;
		document.querySelector("[data-read-time]").textContent = activeChapter.estimasi_baca;
		document.querySelector("[data-lesson-kicker]").textContent = `MODUL ${String(chapterIndex + 1).padStart(2, "0")} / ${CATEGORY_NAMES[category]}`;
		const lessonStatus = document.querySelector("[data-lesson-status]");
		lessonStatus.textContent = progress.passed[activeChapter.id_bab]
			? `Lulus • ${progress.attempts[activeChapter.id_bab]?.score ?? 80}%`
			: `KKM ${activeChapter.kkm}%`;
		lessonStatus.classList.toggle("is-passed", Boolean(progress.passed[activeChapter.id_bab]));
		const content = document.querySelector("#lessonContent");
		content.replaceChildren(safeLessonContent(activeChapter.konten_html));
		document.querySelector("#startQuizButton").disabled = false;
		document.querySelector("#previousChapterButton").disabled = chapterIndex === 0;
		document.querySelector("#nextChapterButton").disabled = chapterIndex >= chapters.length - 1
			|| !isChapterUnlocked(chapters, chapterIndex + 1, progress.passed);
		document.querySelector("#previousChapterButton").onclick = () => selectChapter(category, chapters[chapterIndex - 1]);
		document.querySelector("#nextChapterButton").onclick = () => selectChapter(category, chapters[chapterIndex + 1]);
		quizArea.hidden = true;
		renderSidebar();
		updateLocation();
	};

	function selectChapter(nextCategory, chapter) {
		category = nextCategory;
		activeChapter = chapter;
		renderLesson();
		setDrawer(false);
		window.scrollTo({ top: 0, behavior: "smooth" });
	}

	const renderQuiz = () => {
		quizQuestions.replaceChildren();
		activeChapter.kuis_bab.forEach((question, index) => {
			const field = document.createElement("fieldset");
			field.className = "quiz-question";
			const legend = document.createElement("legend");
			legend.innerHTML = `<span class="quiz-question-number">${String(index + 1).padStart(2, "0")}</span>${escapeHtml(question.pertanyaan)}`;
			field.append(legend);
			const options = document.createElement("div");
			options.className = "quiz-option-list";
			for (const key of ["A", "B", "C", "D", "E"]) {
				const label = document.createElement("label");
				label.className = "quiz-option";
				label.innerHTML = `<input type="radio" name="quiz-${index}" value="${key}" required><span class="option-letter">${key}</span><span>${escapeHtml(question.opsi[key])}</span>`;
				options.append(label);
			}
			field.append(options);
			quizQuestions.append(field);
		});
		document.querySelector("#quizCounter").textContent = `${activeChapter.kuis_bab.length} soal • KKM ${activeChapter.kkm}%`;
	};

	const openFeedback = (passed, score, nextChapter) => {
		document.querySelector("#feedbackKicker").textContent = passed ? "BAB LULUS" : "TETAP SEMANGAT";
		document.querySelector("#feedbackTitle").textContent = passed ? "Yeayy, Reva lulus!" : "Kamu sedang bertumbuh";
		document.querySelector("#feedbackIcon").textContent = passed ? "♥" : "♡";
		document.querySelector("#feedbackMessage").textContent = passed
			? "Yeayy! Pintar banget sih kesayanganku Revaaa 🎉 Nilai kamu tembus KKM! Satu langkah makin dekat jadi ASN nih. Lanjut bab berikutnya yuk sayang! 😘"
			: "Gapapa sayangku Reva, salah itu bagian dari proses belajar. Peluk jauh dulu 🤗 Baca ulang catatannya sebentar yuk, habis itu kita coba lagi ya cantik! ❤️";
		document.querySelector("#feedbackScore").textContent = `Nilai kamu ${score}% • KKM ${activeChapter.kkm}%`;
		const primary = document.querySelector("#feedbackPrimary");
		primary.textContent = passed && nextChapter ? "Lanjut bab berikutnya" : "Kembali ke materi";
		primary.onclick = () => {
			feedbackDialog.close();
			if (passed && nextChapter) selectChapter(category, nextChapter);
			else document.querySelector("#lessonContent").scrollIntoView({ behavior: "smooth", block: "start" });
		};
		if (typeof feedbackDialog.showModal === "function") feedbackDialog.showModal();
		else feedbackDialog.setAttribute("open", "");
	};

	try {
		materials = await loadMaterials();
		const params = new URLSearchParams(location.search);
		const requestedCategory = params.get("kategori")?.toLowerCase();
		category = Object.hasOwn(materials, requestedCategory) ? requestedCategory : "twk";
		const chapters = materials[category];
		const progress = getProgress();
		const requestedId = params.get("bab");
		const requestedIndex = chapters.findIndex((chapter) => chapter.id_bab === requestedId);
		const requestedUnlocked = requestedIndex >= 0 && isChapterUnlocked(chapters, requestedIndex, progress.passed);
		activeChapter = requestedUnlocked
			? chapters[requestedIndex]
			: chapters[nextAvailableIndex(chapters, progress.passed)];
		renderLesson();

		list.addEventListener("click", (event) => {
			const button = event.target.closest("button[data-chapter-id]");
			if (!button || button.disabled) return;
			const nextCategory = button.dataset.category;
			const chapter = materials[nextCategory].find((item) => item.id_bab === button.dataset.chapterId);
			if (chapter) selectChapter(nextCategory, chapter);
		});
		toggle.addEventListener("click", () => setDrawer(!sidebar.classList.contains("is-open")));
		closeButton.addEventListener("click", () => setDrawer(false));
		overlay.addEventListener("click", () => setDrawer(false));

		document.querySelector("#startQuizButton").addEventListener("click", () => {
			renderQuiz();
			quizArea.hidden = false;
			quizArea.scrollIntoView({ behavior: "smooth", block: "start" });
		});
		quizForm.addEventListener("submit", (event) => {
			event.preventDefault();
			const formData = new FormData(quizForm);
			const correct = activeChapter.kuis_bab.reduce((score, question, index) => (
				score + (formData.get(`quiz-${index}`) === question.kunci ? 1 : 0)
			), 0);
			const score = Math.round((correct / activeChapter.kuis_bab.length) * 100);
			const passed = score >= activeChapter.kkm;
			const saved = getProgress();
			saved.attempts[activeChapter.id_bab] = { score, correct, total: activeChapter.kuis_bab.length, attemptedAt: new Date().toISOString() };
			if (passed) saved.passed[activeChapter.id_bab] = true;
			writeStore(accountStorageKey(STORAGE_KEYS.progress), saved);
			const chapterIndex = materials[category].findIndex((chapter) => chapter.id_bab === activeChapter.id_bab);
			const nextChapter = passed ? materials[category][chapterIndex + 1] ?? null : null;
			renderLesson();
			openFeedback(passed, score, nextChapter);
		});
		document.querySelectorAll("[data-feedback-close]").forEach((button) => {
			button.addEventListener("click", () => feedbackDialog.close());
		});
		feedbackDialog.addEventListener("click", (event) => {
			if (event.target === feedbackDialog) feedbackDialog.close();
		});
	} catch (error) {
		status.textContent = `Ruang belajar belum dapat dimuat. ${error.message}`;
	}
}

const currentPage = document.querySelector("[data-page]");
if (currentPage && currentPage.dataset.page !== "login" && !getLocalSession()) {
	const next = `${location.pathname.replace(/^\//, "")}${location.search}`;
	location.replace(`login.html?next=${encodeURIComponent(next)}`);
} else if (currentPage && currentPage.dataset.page !== "login") {
	const session = getLocalSession();
	document.querySelectorAll("[data-user-label]").forEach((label) => { label.textContent = session?.email ?? "Akun lokal"; });
	document.querySelectorAll("[data-logout]").forEach((button) => {
		button.addEventListener("click", () => {
			logoutLocal();
			location.replace("login.html");
		});
	});
	if (currentPage.dataset.page === "dashboard") void initDashboard();
	if (currentPage.dataset.page === "classroom") void initClassroom();
}
