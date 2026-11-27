/* EcoTek Study Agent - quiz extraction, suggestion, highlight */
(function () {
  'use strict';
  var ECO = window.__ECO;
  if (!ECO || ECO.Quiz) return;

  var OPTION_HINT = [
    '.o_wslides_js_quiz_answer',
    '.o_wslides_quiz_answer',
    '[class*="answer"]',
    '[class*="option"]',
    '[class*="choice"]',
    '[class*="dap-an"]',
    '[class*="cau-tra-loi"]',
    '[class*="quiz"] li',
    '[class*="quiz"] a',
    '[role="radio"]',
    '[role="option"]',
    '.list-group-item',
    'fieldset label'
  ].join(',');

  var QUESTION_HINT = [
    '.o_wslides_js_quiz_question',
    '.o_wslides_quiz_question',
    '[class*="question"]',
    '[class*="cau-hoi"]',
    '[class*="quiz-title"]',
    'legend',
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'strong'
  ].join(',');

  // Chỉ nhận câu hỏi trắc nghiệm thật — không nhận tiêu đề bài / danh sách điều kiện.
  function looksLikeQuestion(text) {
    var t = ECO.norm(text || '');
    if (t.length < 12) return false;
    if (looksLikeLessonHeading(t)) return false;
    if (/\?/.test(text || '')) return true;
    return /(?:^|\b)(cau\s*\d+|cau hoi|chon (dap an|phuong an)|dap an nao|truong hop nao|y nao (sau day )?dung|phuong an nao)\b/.test(
      t
    );
  }

  function looksLikeLessonHeading(text) {
    var t = ECO.norm(text || '');
    return /^(?:\d+(\.\d+)*\.?\s+)?(dieu kien|yeu cau|quy dinh|noi dung|muc tieu|huong dan|ghi nho|luu y|phan \d+|chuong \d+)\b/.test(
      t
    );
  }

  // Danh sách a) b) c) … trong bài lý thuyết (không phải 4 đáp án).
  function isInfoLetterList(parent) {
    if (!parent) return false;
    var kids = parent.children ? Array.prototype.slice.call(parent.children) : [];
    var letters = [];
    kids.forEach(function (el) {
      if (!ECO.dom.isVisible(el)) return;
      var t = ECO.dom.textOf(el).replace(/\s+/g, ' ').trim();
      var m = t.match(/^([A-Ha-h])[\).:\-]\s+\S/);
      if (m) letters.push(m[1].toUpperCase());
    });
    if (letters.length > 4) return true;
    for (var i = 0; i < letters.length; i++) {
      if (letters[i].charCodeAt(0) > 68) return true; // E/F/G/H → danh sách dài, không phải A–D
    }
    var blob = ECO.norm(ECO.dom.textOf(parent)).slice(0, 400);
    if (
      /(dieu kien|yeu cau|quy dinh|xe .+ phai|phai dam bao|gom cac|bao gom|cac truong hop sau)\b/.test(
        blob
      ) &&
      !/\?|chon dap an|cau hoi|dap an nao/.test(blob)
    ) {
      return true;
    }
    return false;
  }

  function inQuizShell(el) {
    if (!el || !el.closest) return false;
    return !!el.closest(
      '.o_wslides_js_quiz_container, .o_wslides_js_quiz_question, .o_wslides_quiz, [class*="o_wslides_js_quiz"], form[class*="quiz"], fieldset'
    );
  }

  function Quiz() {
    this.current = null;
    this.suggestion = null;
    this.historyId = null;
    this.lastSignature = '';
    this.evaluating = false;
    this._evalP = null;
    this.resultTimer = null;
    this.autoPicked = false;
  }

  Quiz.prototype.optionRow = function (input) {
    return (
      (input.closest && input.closest('label')) ||
      (input.closest && input.closest('li')) ||
      (input.closest && input.closest('[class*="answer"], [class*="option"], [class*="choice"]')) ||
      input.parentElement
    );
  };

  Quiz.prototype.collectInputs = function () {
    var list = ECO.dom
      .queryAll('input[type="radio"], input[type="checkbox"]')
      .filter(function (inp) {
        if (!ECO.dom.isVisible(inp)) return false;
        // Ưu tiên input trong khối quiz; bỏ radio rải rác của form khác
        return inQuizShell(inp) || !!inp.closest('fieldset, form, [class*="quiz"], [class*="question"]');
      });
    if (!list.length) {
      // Fallback: mọi radio visible, nhưng chỉ khi ≥2 cùng name và có vẻ quiz
      list = ECO.dom.queryAll('input[type="radio"], input[type="checkbox"]').filter(ECO.dom.isVisible);
    }
    if (!list.length) return [];
    var groups = new Map();
    list.forEach(function (inp) {
      var key = inp.name || 'no-name';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(inp);
    });
    var best = [];
    groups.forEach(function (arr) {
      if (arr.length > best.length) best = arr;
    });
    return best.length >= 2 ? best : [];
  };

  Quiz.prototype.collectFallbackOptions = function () {
    var candidates = ECO.dom.queryAll(OPTION_HINT).filter(function (el) {
      if (!ECO.dom.isVisible(el)) return false;
      var t = ECO.dom.textOf(el);
      return t && t.length >= 2 && t.length <= 300;
    });
    // keep elements that share a parent (a real answer list)
    var byParent = new Map();
    candidates.forEach(function (el) {
      var p = el.parentElement;
      if (!p) return;
      if (!byParent.has(p)) byParent.set(p, []);
      byParent.get(p).push(el);
    });
    var best = [];
    byParent.forEach(function (arr) {
      if (arr.length >= 2 && arr.length <= 8 && arr.length > best.length) best = arr;
    });
    return best;
  };

  Quiz.prototype.collectLetterOptions = function () {
    var nodes = ECO.dom.queryAll(
      'li, label, p, .list-group-item, [class*="answer"], [class*="option"]'
    );
    var hits = nodes.filter(function (el) {
      if (!ECO.dom.isVisible(el)) return false;
      if (el.querySelector && el.querySelector('li, label')) return false;
      var t = ECO.dom.textOf(el).replace(/\s+/g, ' ').trim();
      return /^[A-Da-d][\).:\-]\s+\S/.test(t) && t.length <= 300;
    });
    var byParent = new Map();
    hits.forEach(function (el) {
      var p = el.parentElement;
      if (!p || isInfoLetterList(p)) return;
      if (!byParent.has(p)) byParent.set(p, []);
      byParent.get(p).push(el);
    });
    var best = [];
    byParent.forEach(function (arr) {
      if (arr.length >= 2 && arr.length <= 4 && arr.length > best.length) best = arr;
    });
    return best;
  };

  Quiz.prototype.findQuestionText = function (container, optionTexts) {
    var custom = ECO.settings.selectors && ECO.settings.selectors.question;
    if (custom) {
      var el = ECO.dom.queryAll(custom)[0];
      if (el) {
        var ct = ECO.dom.textOf(el);
        if (ct && ct.length > 5) return ct;
      }
    }

    var normOpts = optionTexts.map(function (t) {
      return ECO.norm(t);
    });
    var pool = ECO.dom.queryAll(QUESTION_HINT, container).filter(function (el) {
      if (!ECO.dom.isVisible(el)) return false;
      var t = ECO.dom.textOf(el);
      if (!t || t.length < 12 || t.length > 800) return false;
      var n = ECO.norm(t);
      return normOpts.indexOf(n) < 0;
    });

    var withHint = pool.filter(function (el) {
      return /question|cau-hoi|quiz/i.test(String(el.className || '') + ' ' + (el.id || ''));
    });
    var list = withHint.length ? withHint : pool;
    if (!list.length) return '';

    list.sort(function (a, b) {
      return ECO.dom.textOf(b).length - ECO.dom.textOf(a).length;
    });
    var text = ECO.dom.textOf(list[0]);

    // if the chosen node is a wrapper, cut everything from the first answer on
    var firstOpt = optionTexts[0];
    if (firstOpt) {
      var idx = text.indexOf(firstOpt);
      if (idx > 20) text = text.slice(0, idx);
    }
    return text.trim();
  };

  Quiz.prototype.rejectScan = function () {
    this.clearHighlight();
    this.clearStrayHighlights();
    this.current = null;
    this.suggestion = null;
    return null;
  };

  Quiz.prototype.clearStrayHighlights = function () {
    ECO.dom.queryAll('.eco-suggest').forEach(function (el) {
      el.classList.remove('eco-suggest');
      el.removeAttribute('data-eco-badge');
    });
  };

  Quiz.prototype.scan = function () {
    var inputs = this.collectInputs();
    var rows = [];
    var optionTexts = [];
    var container = null;
    var usedFallback = false;

    if (inputs.length >= 2) {
      rows = inputs.map(this.optionRow, this);
      optionTexts = rows.map(function (row, i) {
        var t = ECO.dom.textOf(row);
        if (!t) t = ECO.dom.textOf(inputs[i]);
        return t.replace(/\s+/g, ' ').trim();
      });
      container =
        inputs[0].closest(
          '.o_wslides_js_quiz_container, fieldset, form, [class*="quiz"], [class*="question"]'
        ) || inputs[0].parentElement;
    } else {
      usedFallback = true;
      var custom = ECO.settings.selectors && ECO.settings.selectors.answers;
      var els = custom ? ECO.dom.queryAll(custom) : [];
      if (els.length < 2) {
        // Chỉ lấy list chữ khi nằm trong khối quiz Odoo — tránh a) b) c) của bài lý thuyết
        els = this.collectFallbackOptions().filter(function (el) {
          return inQuizShell(el);
        });
      }
      if (els.length < 2) {
        els = this.collectLetterOptions().filter(function (el) {
          return inQuizShell(el);
        });
      }
      if (els.length >= 2) {
        rows = els;
        optionTexts = els.map(function (el) {
          return ECO.dom.textOf(el).replace(/\s+/g, ' ').trim();
        });
        container = els[0].parentElement;
      }
    }

    if (!rows.length) return this.rejectScan();
    if (container && isInfoLetterList(container)) return this.rejectScan();

    var question = this.findQuestionText(container || document, optionTexts);
    if (!question) {
      var heading = ECO.dom
        .queryAll(
          '.o_wslides_js_quiz_question, h1, h2, h3, h4, .o_wslides_lesson_title'
        )
        .filter(ECO.dom.isVisible)[0];
      question = heading ? ECO.dom.textOf(heading) : '';
    }

    if (looksLikeLessonHeading(question)) return this.rejectScan();

    var shelled = inQuizShell(rows[0]) || inQuizShell(container) || (!usedFallback && inQuizShell(inputs[0]));

    // Không có radio → bắt buộc khối quiz + câu hỏi thật
    if (usedFallback) {
      if (!looksLikeQuestion(question)) return this.rejectScan();
      if (!shelled) return this.rejectScan();
    }

    // Có radio nhưng không trong quiz shell → vẫn cần dấu hiệu câu hỏi thật
    if (!usedFallback && !shelled && !looksLikeQuestion(question)) {
      return this.rejectScan();
    }

    if (!question && optionTexts.length >= 2 && shelled) {
      question = 'Đọc câu hỏi trên ảnh.';
    }
    if (!question) return this.rejectScan();

    var signature = ECO.hash(ECO.norm(question) + '|' + optionTexts.join('|'));
    this.current = {
      question: question,
      options: optionTexts,
      rows: rows,
      inputs: inputs,
      container: container,
      signature: signature
    };
    return this.current;
  };

  Quiz.prototype.applyHighlight = function (index, confidence, explanation) {
    var quiz = this.current;
    if (!quiz) return;
    quiz.rows.forEach(function (row) {
      row.classList.remove('eco-suggest');
      row.removeAttribute('data-eco-badge');
      if (row.__ecoTitle !== undefined) {
        if (row.__ecoTitle === null) row.removeAttribute('title');
        else row.setAttribute('title', row.__ecoTitle);
        delete row.__ecoTitle;
      }
    });
    var row = quiz.rows[index];
    if (!row) return;
    row.__ecoTitle = row.getAttribute('title');
    row.setAttribute('title', 'Gợi ý ' + ECO.engine.letterOf(index) + ' · ' + confidence + '%\n' + explanation);
    row.setAttribute('data-eco-badge', ECO.engine.letterOf(index) + ' · ' + confidence + '%');
    row.classList.add('eco-suggest');
  };

  Quiz.prototype.clearHighlight = function () {
    if (!this.current) return;
    this.current.rows.forEach(function (row) {
      row.classList.remove('eco-suggest');
      row.removeAttribute('data-eco-badge');
    });
  };

  /**
   * Ảnh minh họa / biển báo nằm trong khối câu hỏi -> chụp lại bằng canvas.
   * Trả null nếu không có ảnh hoặc ảnh khác origin (canvas bị taint).
   */
  Quiz.prototype.grabImage = function () {
    var quiz = this.current;
    if (!quiz) return null;
    var root = quiz.container || document;
    var imgs = ECO.dom.queryAll('img', root).filter(function (img) {
      if (!ECO.dom.isVisible(img)) return false;
      var r = img.getBoundingClientRect();
      return r.width >= 100 && r.height >= 70;
    });
    if (!imgs.length) return null;

    imgs.sort(function (a, b) {
      var ra = a.getBoundingClientRect();
      var rb = b.getBoundingClientRect();
      return rb.width * rb.height - ra.width * ra.height;
    });

    var img = imgs[0];
    try {
      var w = img.naturalWidth || img.width || 0;
      var h = img.naturalHeight || img.height || 0;
      if (!w || !h) return null;
      var scale = Math.min(1, 1024 / Math.max(w, h));
      var canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(w * scale));
      canvas.height = Math.max(1, Math.round(h * scale));
      var ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      var url = canvas.toDataURL('image/jpeg', 0.85);
      return {
        media_type: 'image/jpeg',
        data: url.split(',')[1],
        width: canvas.width,
        height: canvas.height
      };
    } catch (e) {
      ECO.log('không lấy được ảnh (khác origin)', e);
      return null;
    }
  };

  Quiz.prototype.lessonCrop = function () {
    var quiz = this.current;
    var el =
      (quiz && quiz.container) ||
      document.querySelector(
        '.o_wslides_js_quiz_container, .o_wslides_js_quiz_question, .o_wslides_fs_content, .o_wslides_lesson_content, .o_wslides_lesson_main, main'
      ) ||
      document.body;
    var r = el.getBoundingClientRect();
    var x = Math.max(0, r.left);
    var y = Math.max(0, r.top - 24);
    var w = Math.min(window.innerWidth - x, Math.max(r.width, 200));
    var h = Math.min(window.innerHeight - y, r.height + 24);
    if (w < 100 || h < 80) {
      return {
        x: 0,
        y: 0,
        w: window.innerWidth,
        h: window.innerHeight,
        vw: window.innerWidth,
        vh: window.innerHeight
      };
    }
    return { x: x, y: y, w: w, h: h, vw: window.innerWidth, vh: window.innerHeight };
  };

  Quiz.prototype.captureLesson = function () {
    if (document.hidden) return Promise.resolve(null);
    return ECO.sendBg({ type: 'ECO_CAPTURE_TAB', crop: this.lessonCrop() }).then(function (resp) {
      if (resp && resp.ok && resp.image && resp.image.data) return resp.image;
      ECO.log('capture failed', resp && resp.error);
      return null;
    });
  };

  Quiz.prototype.needsVision = function (quiz) {
    if (ECO.settings.useVision === false) return false;
    var root = (quiz && quiz.container) || document;
    var media = ECO.dom.queryAll('img, canvas, svg', root).filter(function (el) {
      if (!ECO.dom.isVisible(el)) return false;
      var r = el.getBoundingClientRect();
      return r.width >= 70 && r.height >= 40;
    });
    if (media.length) return true;
    if (!quiz.question || quiz.question.length < 24) return true;
    var shortOpts = (quiz.options || []).filter(function (o) {
      return String(o || '').replace(/^[A-Da-d][\).:\-]\s*/, '').length < 10;
    }).length;
    return shortOpts >= 2;
  };

  Quiz.prototype.askClaude = function (quiz, tier, image) {
    return ECO.sendBg({
      type: 'ECO_LLM_ANSWER',
      question: quiz.question,
      options: quiz.options,
      tier: tier,
      image: image || null
    });
  };

  Quiz.prototype.resolveSuggestion = function (quiz) {
    var self = this;

    // Không tô bằng heuristic đoán (~50%) — chỉ KB đã xác nhận hoặc Claude.
    var afterKb = function () {
      return self.captureLesson().then(function (shot) {
        var image = shot || self.grabImage();
        return self.askClaude(quiz, 'smart', image).then(function (resp) {
          if (resp && resp.ok && resp.suggestion) {
            var s = resp.suggestion;
            if (s.index < 0 || s.index >= quiz.options.length) return null;
            // Bỏ gợi ý yếu / model không chắc
            if (Number(s.confidence) < 55) {
              ECO.log('bỏ gợi ý tin cậy thấp', s.confidence);
              return null;
            }
            return s;
          }
          ECO.log('gợi ý lỗi', resp && resp.error);
          return null;
        });
      });
    };

    return ECO.kb
      .get(ECO.engine.kbKey(quiz.question))
      .then(function (hit) {
        if (hit && Number.isInteger(hit.answer) && hit.answer >= 0 && hit.answer < quiz.options.length) {
          return {
            index: hit.answer,
            confidence: hit.confidence || 96,
            explanation: hit.explanation || 'Đã ghi nhớ đáp án đúng cho câu này từ lần làm trước.',
            source: 'kb'
          };
        }
        return afterKb();
      })
      .catch(function () {
        return afterKb();
      });
  };

  Quiz.prototype.evaluate = function (force) {
    var self = this;
    if (this._evalP && !force) return this._evalP;
    var quiz = this.scan();
    if (!quiz || !(quiz.question || (quiz.options && quiz.options.length >= 2))) {
      if (ECO.hud) ECO.hud.quiz('Chưa thấy câu hỏi');
      return Promise.resolve(null);
    }
    if (!force && quiz.signature === this.lastSignature && this.suggestion) {
      return Promise.resolve(this.suggestion);
    }
    this.lastSignature = quiz.signature;
    this.evaluating = true;

    this._evalP = this.resolveSuggestion(quiz)
      .then(function (sug) {
        if (!self.current || self.current.signature !== quiz.signature) return null;
        if (!sug) return null;

        self.suggestion = sug;
        self.applyHighlight(sug.index, sug.confidence, sug.explanation);
        if (ECO.hud) ECO.hud.quiz(ECO.engine.letterOf(sug.index) + ' · ' + sug.confidence + '%');

        return ECO.history
          .add({
            question: quiz.question,
            options: quiz.options,
            suggestedIndex: sug.index,
            confidence: sug.confidence,
            explanation: sug.explanation,
            source: sug.source
          })
          .then(function (item) {
            self.historyId = item ? item.id : null;
            self.watchResult();
            if (ECO.settings.autoSelect && sug.confidence >= ECO.settings.autoSelectThreshold) {
              self.pick(sug.index, true);
            }
            return sug;
          });
      })
      .finally(function () {
        self.evaluating = false;
        self._evalP = null;
      });

    return this._evalP;
  };

  Quiz.prototype.pick = function (index, automated) {
    var quiz = this.current;
    if (!quiz) return false;
    var row = quiz.rows[index];
    if (!row) return false;
    var input = quiz.inputs[index];
    if (input && input.checked) return false;
    this.autoPicked = !!automated;
    ECO.dom.click(input || row);
    if (ECO.hud) ECO.hud.quiz((automated ? 'Tự chọn ' : 'Chọn ') + ECO.engine.letterOf(index));
    return true;
  };

  Quiz.prototype.detectResult = function () {
    var quiz = this.current;
    if (!quiz) return null;
    var correctIdx = -1;
    var wrongIdx = -1;

    quiz.rows.forEach(function (row, i) {
      var cls = String(row.className || '');
      var parentCls = row.parentElement ? String(row.parentElement.className || '') : '';
      var blob = cls + ' ' + parentCls;
      if (/(correct|right|dung|success|text-success|true)/i.test(blob) && !/incorrect|wrong|sai|danger|false/i.test(blob)) {
        if (correctIdx < 0) correctIdx = i;
      }
      if (/(incorrect|wrong|sai|danger|text-danger|false)/i.test(blob)) {
        if (wrongIdx < 0) wrongIdx = i;
      }
    });

    if (correctIdx < 0 && wrongIdx < 0) return null;
    return { correctIndex: correctIdx, wrongIndex: wrongIdx };
  };

  Quiz.prototype.watchResult = function () {
    var self = this;
    if (this.resultTimer) return;
    var start = Date.now();
    this.resultTimer = setInterval(function () {
      var quiz = self.current;
      if (!quiz) {
        clearInterval(self.resultTimer);
        self.resultTimer = null;
        return;
      }
      var res = self.detectResult();
      if (res && res.correctIndex >= 0) {
        clearInterval(self.resultTimer);
        self.resultTimer = null;
        var picked = -1;
        quiz.inputs.forEach(function (inp, i) {
          if (inp.checked) picked = i;
        });
        ECO.history.update(self.historyId, {
          correctIndex: res.correctIndex,
          correct: picked === res.correctIndex,
          picked: picked >= 0 ? picked : null
        });
        if (ECO.settings.logHistory !== false) {
          ECO.kb.set(ECO.engine.kbKey(quiz.question), {
            q: quiz.question.slice(0, 300),
            answer: res.correctIndex,
            confidence: 96,
            explanation: 'Đáp án đã xác nhận trên trang: ' + ECO.engine.letterOf(res.correctIndex),
            updatedAt: Date.now()
          });
        }
        if (ECO.hud) ECO.hud.quiz('Đáp án đúng: ' + ECO.engine.letterOf(res.correctIndex));
      }
      if (Date.now() - start > 90000) {
        clearInterval(self.resultTimer);
        self.resultTimer = null;
      }
    }, 1200);
  };

  Quiz.prototype.status = function () {
    return {
      hasQuestion: !!(this.current && this.current.options && this.current.options.length >= 2),
      question: this.current ? this.current.question.slice(0, 160) : '',
      options: this.current ? this.current.options.slice(0, 8) : [],
      suggestion: this.suggestion
        ? {
            index: this.suggestion.index,
            letter: ECO.engine.letterOf(this.suggestion.index),
            confidence: this.suggestion.confidence,
            explanation: this.suggestion.explanation,
            source: this.suggestion.source
          }
        : null
    };
  };

  ECO.Quiz = Quiz;
})();
