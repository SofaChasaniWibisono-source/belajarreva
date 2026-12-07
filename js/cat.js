import { STORAGE_KEYS, escapeHtml, fetchJson, getProgress, readStore, writeStore } from "./app.js?v=3";
import { accountStorageKey, getLocalSession, logoutLocal } from "./auth.js?v=3";

const CATEGORIES = ["twk", "tiu", "tkp"];
const CATEGORY_LABELS = { twk: "TWK", tiu: "TIU", tkp: "TKP" };
const REQUIRED_COUNTS = { twk: 30, tiu: 35, tkp: 45 };
const PASSING_GRADES = { twk: 65, tiu: 80, tkp: 166 };
const EXAM_DURATION_MS = 100 * 60 * 1000;

const byId = (id) => document.getElementById(id);

function shuffle(items) {
	const result = [...items];
	for (let index = result.length - 1; index > 0; index -= 1) {
		const other = Math.floor(Math.random() * (index + 1));
		[result[index], result[other]] = [result[other], result[index]];
	}
	return result;
}

function formatClock(milliseconds) {
	const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000));
	const hours = String(Math.floor(totalSeconds / 3600)).padStart(2, "0");
	const minutes = String(Math.floor((totalSeconds % 3600) / 60)).padStart(2, "0");
	const seconds = String(totalSeconds % 60).padStart(2, "0");
	return `${hours}:${minutes}:${seconds}`;
}

function formatDate(value) {
	if (!value) return "—";
	return new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

function durationLabel(milliseconds) {
	const totalMinutes = Math.max(0, Math.floor(milliseconds / 60000));
	const hours = Math.floor(totalMinutes / 60);
	const minutes = totalMinutes % 60;
	return hours ? `${hours} jam ${minutes} menit` : `${minutes} menit`;
}

async function loadMaterialsForGate() {
	const entries = await Promise.all(CATEGORIES.map(async (category) => {
		const chapters = await fetchJson(`data/materi_${category}.json`);
		return [category, chapters.map((chapter) => chapter.id_bab)];
	}));
	const progress = getProgress();
	return entries.every(([, ids]) => ids.every((id) => progress.passed[id]));
}

function chooseQuestions(banks) {
	const selected = [];
	for (const category of CATEGORIES) {
		const count = REQUIRED_COUNTS[category];
		if (!Array.isArray(banks[category]) || banks[category].length < count) {
			throw new Error(`Bank ${CATEGORY_LABELS[category]} belum memiliki ${count} soal valid.`);
		}
		for (const item of shuffle(banks[category]).slice(0, count)) selected.push({ category, item });
	}
	return shuffle(selected);
}

function calculateScores(exam) {
	const scores = { twk: 0, tiu: 0, tkp: 0 };
	let answered = 0;
	exam.questions.forEach((question, index) => {
		const answer = exam.answers[index];
		if (!answer) return;
		answered += 1;
		if (question.category === "tkp") scores.tkp += Number(question.item.bobot?.[answer] ?? 0);
		else if (answer === question.item.kunci) scores[question.category] += 5;
	});
	return { scores, answered, total: Object.values(scores).reduce((sum, score) => sum + score, 0) };
}

function initCat() {
	const root = document.querySelector('[data-page="tryout"]');
	if (!root) return;
	if (!getLocalSession()) {
		const next = `${location.pathname.replace(/^\//, "")}${location.search}`;
		location.replace(`login.html?next=${encodeURIComponent(next)}`);
		return;
	}

	const prep = byId("prepStage");
	const examStage = byId("examStage");
	const resultStage = byId("resultStage");
	const status = document.querySelector("[data-cat-status]");
	const session = getLocalSession();
	document.querySelectorAll("[data-user-label]").forEach((label) => { label.textContent = session?.email ?? "Akun lokal"; });
	document.querySelectorAll("[data-logout]").forEach((button) => {
		button.addEventListener("click", () => {
			logoutLocal();
			location.replace("login.html");
		});
	});
	let banks;
	let exam;
	let timerHandle;

	const saveExam = () => writeStore(accountStorageKey(STORAGE_KEYS.activeExam), exam);

	const showStage = (stage) => {
		prep.hidden = stage !== "prep";
		examStage.hidden = stage !== "exam";
		resultStage.hidden = stage !== "result";
		window.scrollTo({ top: 0, behavior: "instant" });
	};

	const updateAnsweredStatus = () => {
		const answered = exam.answers.filter(Boolean).length;
		byId("answeredLabel").textContent = `${answered} / 110`;
		byId("mobileQuestionCount").textContent = `${answered} / 110`;
		byId("examProgressBar").style.width = `${(answered / 110) * 100}%`;
		document.querySelectorAll(".question-number").forEach((button, index) => {
			button.classList.toggle("is-answered", Boolean(exam.answers[index]));
			button.classList.toggle("is-current", index === exam.currentIndex);
			button.setAttribute("aria-current", index === exam.currentIndex ? "true" : "false");
		});
	};

	const closeQuestionDrawer = () => {
		byId("questionSidebar").classList.remove("is-open");
		byId("questionBackdrop").hidden = true;
		byId("questionDrawerToggle").setAttribute("aria-expanded", "false");
		document.body.classList.remove("drawer-open");
	};

	const renderQuestionGrid = () => {
		const grid = byId("questionNumberGrid");
		grid.replaceChildren();
		exam.questions.forEach((question, index) => {
			const button = document.createElement("button");
			button.type = "button";
			button.className = `question-number question-number-${question.category}`;
			button.dataset.questionIndex = String(index);
			button.textContent = String(index + 1);
			button.setAttribute("aria-label", `Soal ${index + 1}${exam.answers[index] ? ", sudah dijawab" : ", belum dijawab"}`);
			grid.append(button);
		});
		updateAnsweredStatus();
	};

	const renderQuestion = () => {
		const index = exam.currentIndex;
		const current = exam.questions[index];
		byId("questionCategory").textContent = CATEGORY_LABELS[current.category];
		byId("questionCategory").className = `subject-pill subject-${current.category}`;
		byId("questionNumberLabel").textContent = `SOAL ${index + 1} DARI 110`;
		byId("currentQuestionTitle").textContent = current.item.pertanyaan;
		const options = byId("answerOptions");
		options.replaceChildren();
		for (const key of ["A", "B", "C", "D", "E"]) {
			const label = document.createElement("label");
			label.className = "answer-option";
			label.innerHTML = `<input type="radio" name="answer" value="${key}" ${exam.answers[index] === key ? "checked" : ""}><span class="answer-key">${key}</span><span class="answer-text">${escapeHtml(current.item.opsi[key])}</span>`;
			options.append(label);
		}
		byId("questionFeedback").textContent = current.category === "tkp"
			? "Pilih respons yang paling sesuai dengan situasi."
			: "Pilih satu jawaban yang paling tepat.";
		updateAnsweredStatus();
		closeQuestionDrawer();
	};

	const moveTo = (index) => {
		if (index < 0 || index >= exam.questions.length) return;
		exam.currentIndex = index;
		saveExam();
		renderQuestion();
	};

	const moveNext = (seekUnanswered = false) => {
		if (exam.currentIndex < exam.questions.length - 1) {
			if (seekUnanswered) {
				const nextEmpty = exam.answers.findIndex((answer, index) => !answer && index > exam.currentIndex);
				moveTo(nextEmpty >= 0 ? nextEmpty : exam.currentIndex + 1);
			} else moveTo(exam.currentIndex + 1);
		} else if (seekUnanswered) {
			const firstEmpty = exam.answers.findIndex((answer) => !answer);
			moveTo(firstEmpty >= 0 ? firstEmpty : 0);
		} else openFinishDialog();
	};

	const updateTimer = () => {
		if (!exam) return;
		const remaining = exam.deadlineAt - Date.now();
		const clock = formatClock(remaining);
		byId("examTimer").textContent = clock;
		byId("mobileTimer").textContent = clock;
		byId("examTimer").classList.toggle("is-low", remaining < 5 * 60 * 1000);
		if (remaining <= 0) finishExam(true);
	};

	const startTimer = () => {
		clearInterval(timerHandle);
		updateTimer();
		timerHandle = window.setInterval(updateTimer, 1000);
	};

	const makeResult = () => {
		const endedAt = new Date().toISOString();
		const values = calculateScores(exam);
		return {
			...exam,
			endedAt,
			durationMs: Math.max(0, Math.min(EXAM_DURATION_MS, Date.now() - new Date(exam.startedAt).getTime())),
			scores: values.scores,
			totalScore: values.total,
			answeredCount: values.answered,
		};
	};

	const renderResult = (result) => {
		byId("resultTotal").textContent = String(result.totalScore);
		const passed = CATEGORIES.every((category) => result.scores[category] >= PASSING_GRADES[category]);
		byId("resultPassing").textContent = passed
			? "Semua ambang subtes tercapai. Keren, Reva!"
			: "Masih ada ambang subtes yang perlu dikejar. Kamu pasti bisa!";
		byId("resultPassing").classList.toggle("is-passed", passed);
		byId("scoreBreakdown").innerHTML = CATEGORIES.map((category) => {
			const reached = result.scores[category] >= PASSING_GRADES[category];
			return `<div class="score-row"><span><i class="break-dot dot-${category}"></i>${CATEGORY_LABELS[category]} <small>PG ${PASSING_GRADES[category]}</small></span><strong>${result.scores[category]} <i class="score-check ${reached ? "is-passed" : ""}" aria-label="${reached ? "lulus" : "belum lulus"}">${reached ? "✓" : "·"}</i></strong></div>`;
		}).join("");
		byId("resultStart").textContent = formatDate(result.startedAt);
		byId("resultEnd").textContent = formatDate(result.endedAt);
		byId("resultDuration").textContent = durationLabel(result.durationMs);
		byId("resultAnswered").textContent = `${result.answeredCount} / 110 soal`;
		byId("resultLove").textContent = passed
			? "Revaaa, kamu berhasil melewati semua ambang! Aku bangga banget sama kamu. Rayakan kecil-kecilan dulu, calon ASN kesayanganku. ♥"
			: "Reva, satu hasil ujian tidak menentukan kemampuanmu. Kita sudah tahu bagian mana yang perlu dilatih, dan aku tetap bangga sama usahamu. Peluk hangat dulu. ♥";
		renderReview(result);
		showStage("result");
	};

	function finishExam(expired = false) {
		if (!exam) return;
		clearInterval(timerHandle);
		const result = makeResult();
		result.expired = expired;
		const previousHistory = readStore(accountStorageKey(STORAGE_KEYS.examHistory), []);
		const historyEntry = {
			startedAt: result.startedAt,
			endedAt: result.endedAt,
			durationMs: result.durationMs,
			scores: result.scores,
			totalScore: result.totalScore,
			answeredCount: result.answeredCount,
			expired: result.expired,
		};
		writeStore(accountStorageKey(STORAGE_KEYS.examHistory), [historyEntry, ...(Array.isArray(previousHistory) ? previousHistory : [])].slice(0, 20));
		writeStore(accountStorageKey(STORAGE_KEYS.lastResult), result);
		writeStore(accountStorageKey(STORAGE_KEYS.activeExam), null);
		exam = null;
		renderResult(result);
	}

	function openFinishDialog() {
		const answered = exam.answers.filter(Boolean).length;
		byId("finishDialogMessage").textContent = `${answered} dari 110 soal sudah dijawab. Jawaban tersimpan akan dihitung dan ujian tidak dapat dilanjutkan.`;
		const dialog = byId("finishConfirmDialog");
		if (typeof dialog.showModal === "function") dialog.showModal();
		else dialog.setAttribute("open", "");
	}

	const renderReview = (result) => {
		const filter = byId("reviewFilter").value;
		const list = byId("reviewList");
		const questions = result.questions
			.map((question, index) => ({ ...question, index, answer: result.answers[index] }))
			.filter((question) => filter === "all" || question.category === filter);
		list.innerHTML = questions.map((question) => {
			const correctText = question.item.opsi[question.item.kunci];
			const selectedText = question.answer ? question.item.opsi[question.answer] : "Tidak dijawab";
			const explanation = question.item.pembahasan || (question.category === "tkp"
				? "Pilihan dengan bobot tertinggi menunjukkan respons yang paling sesuai dengan situasi."
				: "Belum tersedia pembahasan untuk soal ini.");
			const choices = ["A", "B", "C", "D", "E"].map((key) => {
				const classes = ["review-choice"];
				if (key === question.item.kunci) classes.push("is-correct");
				if (key === question.answer) classes.push("is-selected");
				const score = question.category === "tkp" ? ` <small>${question.item.bobot[key]} poin</small>` : "";
				return `<li class="${classes.join(" ")}"><span class="option-letter">${key}</span><span>${escapeHtml(question.item.opsi[key])}</span>${score}</li>`;
			}).join("");
			return `<details class="review-item"><summary><span class="review-index">${String(question.index + 1).padStart(2, "0")}</span><span class="subject-pill subject-${question.category}">${CATEGORY_LABELS[question.category]}</span><span class="review-summary-text">${escapeHtml(question.item.pertanyaan.slice(0, 110))}</span><span class="review-result-mark ${question.answer === question.item.kunci ? "is-correct" : ""}">${question.answer === question.item.kunci ? "✓" : "•"}</span></summary><div class="review-detail"><p class="review-question-text">${escapeHtml(question.item.pertanyaan)}</p><p><strong>Jawaban Reva:</strong> ${escapeHtml(selectedText)}</p><p><strong>Jawaban terbaik:</strong> ${escapeHtml(correctText)}</p><ul class="review-choices">${choices}</ul><p class="review-explanation"><strong>Pembahasan</strong><br>${escapeHtml(explanation)}</p></div></details>`;
		}).join("");
		if (!questions.length) list.innerHTML = '<p class="empty-review">Belum ada soal dalam kategori ini.</p>';
	};

	const beginExam = () => {
		try {
			const questions = chooseQuestions(banks);
			const startedAt = new Date().toISOString();
			exam = {
				questions,
				answers: Array(questions.length).fill(null),
				currentIndex: 0,
				startedAt,
				deadlineAt: Date.now() + EXAM_DURATION_MS,
			};
			writeStore(accountStorageKey(STORAGE_KEYS.lastResult), null);
			saveExam();
			renderQuestionGrid();
			renderQuestion();
			showStage("exam");
			startTimer();
		} catch (error) {
			status.textContent = error.message;
		}
	};

	const openExam = (savedExam) => {
		exam = savedExam;
		renderQuestionGrid();
		renderQuestion();
		showStage("exam");
		startTimer();
	};

	const setupGate = async () => {
		const canStart = await loadMaterialsForGate();
		const button = byId("startExamButton");
		button.disabled = !canStart;
		button.textContent = canStart ? "Mulai Ujian Sekarang →" : "Selesaikan semua bab terlebih dahulu";
		byId("gateNotice").textContent = canStart
			? "Semua bab sudah lulus KKM. Simulasi siap dibuka."
			: "Simulasi CAT akan terbuka setelah seluruh bab TWK, TIU, dan TKP lulus KKM.";
	};

	byId("startExamButton").addEventListener("click", beginExam);
	byId("resumeExamButton").addEventListener("click", () => {
		const saved = readStore(accountStorageKey(STORAGE_KEYS.activeExam), null);
		if (saved?.questions?.length === 110) openExam(saved);
		else beginExam();
	});
	byId("questionNumberGrid").addEventListener("click", (event) => {
		const button = event.target.closest("[data-question-index]");
		if (button) moveTo(Number(button.dataset.questionIndex));
	});
	byId("answerOptions").addEventListener("change", (event) => {
		if (event.target.matches('input[name="answer"]')) {
			exam.answers[exam.currentIndex] = event.target.value;
			saveExam();
			updateAnsweredStatus();
			byId("questionFeedback").textContent = "Jawaban tersimpan.";
		}
	});
	byId("saveNextButton").addEventListener("click", () => moveNext(false));
	byId("skipQuestionButton").addEventListener("click", () => moveNext(true));
	byId("finishExamButton").addEventListener("click", openFinishDialog);
	byId("confirmFinishButton").addEventListener("click", (event) => {
		event.preventDefault();
		byId("finishConfirmDialog").close();
		finishExam(false);
	});
	byId("questionDrawerToggle").addEventListener("click", () => {
		byId("questionSidebar").classList.add("is-open");
		byId("questionBackdrop").hidden = false;
		byId("questionDrawerToggle").setAttribute("aria-expanded", "true");
		document.body.classList.add("drawer-open");
	});
	byId("questionDrawerClose").addEventListener("click", closeQuestionDrawer);
	byId("questionBackdrop").addEventListener("click", closeQuestionDrawer);
	byId("reviewButton").addEventListener("click", () => {
		const panel = byId("reviewPanel");
		panel.hidden = !panel.hidden;
		if (!panel.hidden) panel.scrollIntoView({ behavior: "smooth", block: "start" });
	});
	byId("reviewFilter").addEventListener("change", () => {
		const result = readStore(accountStorageKey(STORAGE_KEYS.lastResult), null);
		if (result) renderReview(result);
	});
	byId("repeatExamButton").addEventListener("click", () => {
		writeStore(accountStorageKey(STORAGE_KEYS.lastResult), null);
		writeStore(accountStorageKey(STORAGE_KEYS.activeExam), null);
		showStage("prep");
		void setupGate();
	});

	void (async () => {
		try {
			banks = Object.fromEntries(await Promise.all(CATEGORIES.map(async (category) => [
				category,
				await fetchJson(`data/soal_${category}.json`),
			])));
			await setupGate();
			const savedExam = readStore(accountStorageKey(STORAGE_KEYS.activeExam), null);
			const lastResult = readStore(accountStorageKey(STORAGE_KEYS.lastResult), null);
			if (savedExam?.questions?.length === 110 && savedExam.deadlineAt > Date.now()) {
				byId("resumeExamButton").hidden = false;
				byId("startExamButton").hidden = true;
				byId("gateNotice").textContent = "Ada ujian yang belum selesai. Lanjutkan dari jawaban terakhir yang tersimpan.";
				openExam(savedExam);
			} else if (savedExam?.questions?.length === 110) {
				exam = savedExam;
				finishExam(true);
			} else if (lastResult?.questions?.length === 110) {
				renderResult(lastResult);
			} else showStage("prep");
		} catch (error) {
			status.textContent = `Simulasi belum dapat dimuat. ${error.message}`;
			byId("startExamButton").disabled = true;
			byId("gateNotice").textContent = "Periksa kembali file bank soal di folder data.";
		}
	})();
}

initCat();
