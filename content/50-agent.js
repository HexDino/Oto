/* EcoTek Study Agent - agent loop: đọc câu hỏi → hỏi Claude → (tùy chọn) chọn đáp án.
 *
 * Chế độ (settings.agentMode):
 *   off    - tắt
 *   assist - chỉ gợi ý + tô sáng, không bấm
 *   auto   - tự bấm đáp án
 *
 * Không tự nộp bài, không lách camera / chống inactivity.
 */
(function () {
  'use strict';
  var ECO = window.__ECO;
  if (!ECO || ECO.Agent) return;

  function Agent() {
    this.timer = null;
    this.running = false;
    this.busy = false;
    this.steps = 0;
    this.answered = {};
    this.lastAction = '';
    this.lastError = '';
    this.idleTicks = 0;
  }

  Agent.prototype.start = function () {
    if (this.timer) return;
    var self = this;
    var interval = Math.max(1500, Number(ECO.settings.agentIntervalMs) || 2500);
    this.running = true;
    this.timer = setInterval(function () {
      self.step();
    }, interval);
    if (ECO.hud) ECO.hud.note('Agent đang chạy · ' + ECO.settings.agentMode, 'ok');
    ECO.log('agent started', ECO.settings.agentMode, interval + 'ms');
  };

  Agent.prototype.stop = function (reason) {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.running = false;
    if (reason && ECO.hud) ECO.hud.note(reason, 'warn');
  };

  Agent.prototype.reset = function () {
    this.steps = 0;
    this.answered = {};
    this.lastError = '';
    this.lastAction = '';
    this.idleTicks = 0;
  };

  Agent.prototype.step = function () {
    var self = this;
    if (this.busy) return;
    if (!ECO.settings.enabled || !ECO.settings.agentMode || ECO.settings.agentMode === 'off') {
      this.stop('');
      return;
    }
    if (this.steps >= (Number(ECO.settings.agentMaxSteps) || 200)) {
      this.stop('Agent dừng: đã đạt giới hạn ' + ECO.settings.agentMaxSteps + ' bước');
      return;
    }

    var quiz = ECO.quiz ? ECO.quiz.scan() : null;
    if (!quiz || !quiz.options || quiz.options.length < 2) {
      this.idleTicks += 1;
      return;
    }
    this.idleTicks = 0;
    if (this.answered[quiz.signature]) return;

    if (Object.keys(this.answered).length > 300) this.answered = {};

    this.busy = true;

    ECO.quiz
      .evaluate()
      .then(function (sug) {
        self.busy = false;
        // Đánh dấu đã xử lý cả khi không gợi ý — tránh gọi lại Claude trên cùng slide
        self.answered[quiz.signature] = true;
        if (!sug) {
          self.lastAction = 'Không phải câu hỏi / chưa có gợi ý chắc';
          return;
        }
        self.steps += 1;
        var letter = ECO.engine.letterOf(sug.index);
        self.lastAction = 'Đáp án ' + letter + ' · ' + sug.confidence + '%';
        if (ECO.hud) ECO.hud.quiz('Agent: ' + letter + ' · ' + sug.confidence + '%');
        if (ECO.settings.agentMode === 'auto' && sug.confidence >= 80) {
          var picked = ECO.quiz.pick(sug.index, true);
          self.lastAction += picked ? ' — đã chọn' : ' — đã chọn trước đó';
        }
      })
      .catch(function (e) {
        self.busy = false;
        self.answered[quiz.signature] = true;
        self.lastError = String((e && e.message) || e);
        if (ECO.hud) ECO.hud.note('Agent lỗi: ' + self.lastError, 'warn');
      });
  };

  Agent.prototype.status = function () {
    return {
      running: this.running,
      mode: ECO.settings.agentMode,
      steps: this.steps,
      busy: this.busy,
      lastAction: this.lastAction,
      lastError: this.lastError
    };
  };

  ECO.Agent = Agent;
})();
