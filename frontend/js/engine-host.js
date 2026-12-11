/* engine-host.js — runs INSIDE the sandboxed engine frame (never imported by the app).
   The app inlines this file into the frame's srcdoc together with one engine's code.

   It provides `kit` (drawing helpers in the blackboard style), builds the controls from the
   engine's parameter list, drives play/pause/step for engines that return step(), checks a
   challenge after every change, and reports to the app with postMessage:
     {type: 'ready'} | {type: 'error', message} | {type: 'resize', height}
     {type: 'interaction'} | {type: 'challenge-met'}
   The frame has no access to the app, its storage or the network (see engines.js for the sandbox). */
(() => {
  const config = window.ENGINE_CONFIG || { schema: [], params: {}, challenge: null };
  delete window.ENGINE_CONFIG;
  const frameToken = config.token || '';
  const rawPostMessage = window.parent.postMessage.bind(window.parent);
  const post = (message) => rawPostMessage({ engineFrame: true, token: frameToken, ...message }, '*');

  let reported = false;
  function fail(error) {
    if (reported) return;
    reported = true;
    const message = (error && (error.stack || error.message)) || String(error);
    post({ type: 'error', message: String(message).slice(0, 1500) });
  }
  window.addEventListener('error', (event) => fail(event.error || event.message));
  window.addEventListener('unhandledrejection', (event) => fail(event.reason));

  /* ---------------- kit: what engine code may use ---------------- */
  const colors = {
    chalk: '#f4f4ee', dim: 'rgba(244,244,238,.35)', faint: 'rgba(244,244,238,.14)',
    pink: '#ff7eb6', yellow: '#ffe066', mint: '#7ee8c7', lavender: '#c9b6ff', orange: '#ffb26b', red: '#ff6b6b',
  };
  const palette = [colors.pink, colors.yellow, colors.mint, colors.lavender, colors.orange];
  const font = '"Klee One", "Comic Sans MS", sans-serif';

  /* A crisp (high-DPI) canvas that fills the stage width. Returns {canvas, ctx, width, height}. */
  function canvas(height = 300) {
    const element = document.createElement('canvas');
    const width = Math.max(200, stage.clientWidth);
    const ratio = window.devicePixelRatio || 1;
    element.width = width * ratio;
    element.height = height * ratio;
    element.style.width = width + 'px';
    element.style.height = height + 'px';
    stage.appendChild(element);
    const ctx = element.getContext('2d');
    ctx.scale(ratio, ratio);
    ctx.font = `15px ${font}`;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    return { canvas: element, ctx, width, height };
  }

  function clear(ctx) {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.restore();
  }

  function format(value, digits = 2) {
    if (!Number.isFinite(value)) return String(value);
    return Number(value.toFixed(digits)).toString();
  }

  /* A 2-D plot area on a canvas context: maps data to pixels and draws in chalk style.
     options: {x: [min, max], y: [min, max], width, height, padding, xLabel, yLabel} */
  function plot(ctx, options) {
    const padding = options.padding ?? 36;
    const [xMin, xMax] = options.x;
    const [yMin, yMax] = options.y;
    const width = options.width ?? ctx.canvas.width / (window.devicePixelRatio || 1);
    const height = options.height ?? ctx.canvas.height / (window.devicePixelRatio || 1);
    const toX = (value) => padding + ((value - xMin) / (xMax - xMin || 1)) * (width - 2 * padding);
    const toY = (value) => height - padding - ((value - yMin) / (yMax - yMin || 1)) * (height - 2 * padding);
    const api = {
      x: toX,
      y: toY,
      axes({ ticks = 5 } = {}) {
        ctx.save();
        ctx.strokeStyle = colors.dim;
        ctx.lineWidth = 1.5;
        ctx.font = `13px ${font}`;
        /* labels in light chalk with a dark halo, so a curve running behind them never hides them */
        const tickLabel = (text, x, y, align) => {
          ctx.textAlign = align;
          ctx.lineWidth = 3;
          ctx.strokeStyle = 'rgba(20,45,35,.85)';
          ctx.strokeText(text, x, y);
          ctx.fillStyle = '#cfe8d8';
          ctx.fillText(text, x, y);
        };
        /* on narrow plots, fewer ticks so the numbers don't collide */
        ticks = Math.max(2, Math.min(ticks, Math.floor((width - 2 * padding) / 70)));
        const zeroY = toY(Math.min(Math.max(0, yMin), yMax));
        const zeroX = toX(Math.min(Math.max(0, xMin), xMax));
        ctx.beginPath();
        ctx.moveTo(padding, zeroY);
        ctx.lineTo(width - padding, zeroY);
        ctx.moveTo(zeroX, padding);
        ctx.lineTo(zeroX, height - padding);
        ctx.stroke();
        ctx.strokeStyle = colors.dim;
        ctx.lineWidth = 1.5;
        for (let index = 0; index <= ticks; index++) {
          const xValue = xMin + ((xMax - xMin) * index) / ticks;
          const yValue = yMin + ((yMax - yMin) * index) / ticks;
          tickLabel(format(xValue, 2), toX(xValue), zeroY + 16, 'center');
          /* y labels sit left of the plot area, outside the curve */
          if (yValue !== 0) tickLabel(format(yValue, 2), padding - 4, toY(yValue) + 4, 'right');
        }
        ctx.textAlign = 'left';
        ctx.fillStyle = colors.chalk;
        ctx.font = `14px ${font}`;
        if (options.xLabel) ctx.fillText(options.xLabel, width - padding - ctx.measureText(options.xLabel).width, zeroY - 8);
        if (options.yLabel) ctx.fillText(options.yLabel, zeroX + 8, padding - 8);
        ctx.restore();
        return api;
      },
      /* fn: x => y, or an array of [x, y] points */
      line(fn, color = colors.pink, lineWidth = 3) {
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = lineWidth;
        ctx.beginPath();
        const points = Array.isArray(fn)
          ? fn
          : Array.from({ length: 401 }, (_, index) => {
              const xValue = xMin + ((xMax - xMin) * index) / 400;
              return [xValue, fn(xValue)];
            });
        let started = false;
        points.forEach(([xValue, yValue]) => {
          if (!Number.isFinite(yValue)) {
            started = false;
            return;
          }
          const clamped = Math.max(yMin - (yMax - yMin), Math.min(yMax + (yMax - yMin), yValue));
          if (started) ctx.lineTo(toX(xValue), toY(clamped));
          else ctx.moveTo(toX(xValue), toY(clamped));
          started = true;
        });
        ctx.stroke();
        ctx.restore();
        return api;
      },
      /* shades the area under fn between from and to */
      area(fn, from, to, color = 'rgba(255,126,182,.3)') {
        ctx.save();
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(toX(from), toY(0));
        for (let index = 0; index <= 200; index++) {
          const xValue = from + ((to - from) * index) / 200;
          const yValue = fn(xValue);
          ctx.lineTo(toX(xValue), toY(Number.isFinite(yValue) ? Math.min(yValue, yMax) : 0));
        }
        ctx.lineTo(toX(to), toY(0));
        ctx.closePath();
        ctx.fill();
        ctx.restore();
        return api;
      },
      point(xValue, yValue, color = colors.yellow, label = '') {
        ctx.save();
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(toX(xValue), toY(yValue), 5, 0, Math.PI * 2);
        ctx.fill();
        if (label) {
          ctx.font = `13px ${font}`;
          ctx.fillText(label, toX(xValue) + 8, toY(yValue) - 8);
        }
        ctx.restore();
        return api;
      },
      text(label, xValue, yValue, color = colors.chalk) {
        ctx.save();
        ctx.fillStyle = color;
        ctx.font = `14px ${font}`;
        ctx.fillText(label, toX(xValue), toY(yValue));
        ctx.restore();
        return api;
      },
    };
    return api;
  }

  /* Draws boxes for an array (algorithms): highlights = {index: color}, pointers = {label: index} */
  function bars(ctx, values, { highlights = {}, pointers = {}, width, height = 200, maxValue } = {}) {
    width = width ?? ctx.canvas.width / (window.devicePixelRatio || 1);
    const top = Math.max(1, maxValue ?? Math.max(...values.map(Number).filter(Number.isFinite), 1));
    const slot = width / Math.max(1, values.length);
    ctx.save();
    ctx.font = `14px ${font}`;
    ctx.textAlign = 'center';
    values.forEach((value, index) => {
      const barHeight = (Math.max(0, Number(value)) / top) * (height - 50);
      ctx.fillStyle = highlights[index] || colors.faint;
      ctx.strokeStyle = colors.chalk;
      ctx.lineWidth = 1.5;
      const left = index * slot + slot * 0.12;
      ctx.fillRect(left, height - 30 - barHeight, slot * 0.76, barHeight);
      ctx.strokeRect(left, height - 30 - barHeight, slot * 0.76, barHeight);
      ctx.fillStyle = colors.chalk;
      ctx.fillText(String(value), index * slot + slot / 2, height - 12);
    });
    Object.entries(pointers).forEach(([label, index], order) => {
      if (index == null || index < 0) return;
      ctx.fillStyle = palette[order % palette.length];
      ctx.fillText('▲ ' + label, index * slot + slot / 2, height + 6);
    });
    ctx.restore();
  }

  /* a line of text under/over the drawing, e.g. "comparisons: 4" */
  function label(text) {
    const element = document.createElement('div');
    element.className = 'kit-label';
    element.textContent = text;
    stage.appendChild(element);
    return { set: (value) => (element.textContent = value), element };
  }

  /* schema: the param list with min/max, so engines can pick FIXED axes that fit every setting */
  const kit = { colors, palette, font, canvas, clear, plot, bars, label, format, schema: config.schema };

  /* ---------------- controls built from the parameter list ---------------- */
  const stage = document.getElementById('stage');
  const controls = document.getElementById('controls');
  const startParams = { ...config.params };
  /* ONE live object, handed to createEngine/update/reset and changed in place, so engine code that
     keeps a reference (e.g. reads `params` inside state()) always sees the current values. */
  const params = { ...config.params };
  let engine = null;
  let playTimer = null;

  function schemaDefault(entry) {
    if (entry.default !== undefined) return entry.default;
    if (entry.type === 'boolean') return false;
    if (entry.type === 'choice') return (entry.options || [])[0];
    if (entry.type === 'text') return '';
    return entry.min ?? 0;
  }
  config.schema.forEach((entry) => {
    if (params[entry.name] === undefined) params[entry.name] = startParams[entry.name] = schemaDefault(entry);
  });

  function buildControls() {
    controls.innerHTML = '';
    config.schema.forEach((entry) => {
      const row = document.createElement('label');
      row.className = 'control';
      const name = document.createElement('span');
      name.textContent = entry.label || entry.name;
      row.appendChild(name);
      let input;
      if (entry.type === 'boolean') {
        input = document.createElement('input');
        input.type = 'checkbox';
        input.checked = !!params[entry.name];
        input.onchange = () => changeParam(entry.name, input.checked);
      } else if (entry.type === 'choice') {
        input = document.createElement('select');
        (entry.options || []).forEach((option) => input.appendChild(new Option(option, option)));
        input.value = params[entry.name];
        input.onchange = () => changeParam(entry.name, input.value);
      } else if (entry.type === 'text') {
        input = document.createElement('input');
        input.type = 'text';
        input.value = params[entry.name];
        input.onchange = () => changeParam(entry.name, input.value);
      } else {
        input = document.createElement('input');
        input.type = 'range';
        const value = Number(params[entry.name]);
        /* Net-san may set an extreme value outside the usual range; widen the slider to show it. */
        input.min = Math.min(entry.min ?? 0, value);
        input.max = Math.max(entry.max ?? 10, value);
        input.step = entry.step ?? 'any';
        input.value = value;
        const shown = document.createElement('output');
        shown.textContent = format(value, 3);
        input.oninput = () => {
          shown.textContent = format(Number(input.value), 3);
          changeParam(entry.name, Number(input.value));
        };
        row.append(input, shown);
        controls.appendChild(row);
        return;
      }
      row.appendChild(input);
      controls.appendChild(row);
    });

    const buttons = document.createElement('div');
    buttons.className = 'buttons';
    if (engine && typeof engine.step === 'function') {
      buttons.append(
        button('⏮', 'Restart', restart),
        button('▶', 'Play / pause', togglePlay, 'play'),
        button('⏭', 'One step', () => runStep()),
      );
    }
    buttons.appendChild(button('↺', "Back to Net-san's setting", resetToStart));
    controls.appendChild(buttons);
  }

  function button(text, title, onClick, id) {
    const element = document.createElement('button');
    element.type = 'button';
    element.textContent = text;
    element.title = title;
    element.setAttribute('aria-label', title);
    if (id) element.id = id;
    element.onclick = onClick;
    return element;
  }

  function guarded(action) {
    try {
      return action();
    } catch (error) {
      stopPlaying();
      fail(error);
    }
  }

  function changeParam(name, value) {
    params[name] = value;
    post({ type: 'interaction' });
    guarded(() => {
      if (typeof engine.reset === 'function' && typeof engine.step === 'function') {
        stopPlaying();
        engine.reset(params);
      }
      engine.update(params);
    });
    checkChallenge();
  }

  function runStep() {
    const done = guarded(() => engine.step());
    post({ type: 'interaction' });
    checkChallenge();
    if (done === true) stopPlaying();
  }

  function stopPlaying() {
    clearInterval(playTimer);
    playTimer = null;
    const playButton = document.getElementById('play');
    if (playButton) playButton.textContent = '▶';
  }

  function togglePlay() {
    if (playTimer) return stopPlaying();
    const interval = Math.max(16, Number(engine.stepInterval) || 650);
    playTimer = setInterval(runStep, interval);
    document.getElementById('play').textContent = '⏸';
  }

  function restart() {
    stopPlaying();
    guarded(() => {
      if (typeof engine.reset === 'function') engine.reset(params);
      engine.update(params);
    });
    checkChallenge();
  }

  function resetToStart() {
    Object.assign(params, startParams);
    buildControls();
    restart();
  }

  /* ---------------- challenge (evaluated without eval / new Function) ---------------- */
  const SAFE_MATH_CALLS = new Set([
    'abs', 'round', 'floor', 'ceil', 'min', 'max', 'sqrt', 'pow',
    'log', 'log2', 'log10', 'exp', 'sin', 'cos', 'tan', 'sign', 'trunc', 'hypot',
  ]);
  const SAFE_MATH_CONSTANTS = { PI: Math.PI, E: Math.E };
  const FORBIDDEN_STATE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
  const CHALLENGE_TOKEN =
    /\s*(?:((?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)|('(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")|(===|!==|==|!=|<=|>=|&&|\|\||\*\*|[+\-*/%<>!?:.,()[\]])|([A-Za-z_$][A-Za-z0-9_$]*))/y;

  function unquoteLiteral(rawLiteral) {
    return rawLiteral.slice(1, -1).replace(/\\(.)/g, '$1');
  }

  function tokenizeChallenge(source) {
    const tokens = [];
    let position = 0;
    while (position < source.length) {
      if (!source.slice(position).trim()) break;
      CHALLENGE_TOKEN.lastIndex = position;
      const match = CHALLENGE_TOKEN.exec(source);
      if (!match || CHALLENGE_TOKEN.lastIndex === position) {
        throw new Error('Unexpected character in challenge check.');
      }
      position = CHALLENGE_TOKEN.lastIndex;
      if (match[1] !== undefined) tokens.push({ kind: 'number', value: Number(match[1]) });
      else if (match[2] !== undefined) tokens.push({ kind: 'string', value: unquoteLiteral(match[2]) });
      else if (match[3] !== undefined) tokens.push({ kind: 'operator', value: match[3] });
      else if (match[4] !== undefined) tokens.push({ kind: 'identifier', value: match[4] });
    }
    return tokens;
  }

  function compileChallengeExpression(source) {
    const tokens = tokenizeChallenge(String(source || '').trim());
    if (!tokens.length) throw new Error('Empty challenge check.');
    let cursor = 0;
    const peek = () => (cursor < tokens.length ? tokens[cursor] : null);
    const matchOperator = (symbol) => {
      const current = peek();
      if (current && current.kind === 'operator' && current.value === symbol) {
        cursor++;
        return true;
      }
      return false;
    };
    const expectOperator = (symbol) => {
      if (!matchOperator(symbol)) throw new Error(`Expected "${symbol}" in challenge check.`);
    };
    const expectIdentifier = () => {
      const current = peek();
      if (!current || current.kind !== 'identifier') throw new Error('Expected identifier in challenge check.');
      cursor++;
      return current.value;
    };

    function parseTernary() {
      const condition = parseLogicalOr();
      if (!matchOperator('?')) return condition;
      const whenTrue = parseTernary();
      expectOperator(':');
      const whenFalse = parseTernary();
      return (currentState) => (condition(currentState) ? whenTrue(currentState) : whenFalse(currentState));
    }

    function parseLogicalOr() {
      let left = parseLogicalAnd();
      while (matchOperator('||')) {
        const previous = left;
        const right = parseLogicalAnd();
        left = (currentState) => previous(currentState) || right(currentState);
      }
      return left;
    }

    function parseLogicalAnd() {
      let left = parseEquality();
      while (matchOperator('&&')) {
        const previous = left;
        const right = parseEquality();
        left = (currentState) => previous(currentState) && right(currentState);
      }
      return left;
    }

    function parseEquality() {
      let left = parseRelational();
      while (true) {
        const current = peek();
        if (!current || current.kind !== 'operator' || !['===', '!==', '==', '!='].includes(current.value)) break;
        const operatorSymbol = current.value;
        cursor++;
        const previous = left;
        const right = parseRelational();
        if (operatorSymbol === '===') left = (currentState) => previous(currentState) === right(currentState);
        else if (operatorSymbol === '!==') left = (currentState) => previous(currentState) !== right(currentState);
        else if (operatorSymbol === '==') left = (currentState) => previous(currentState) == right(currentState);
        else left = (currentState) => previous(currentState) != right(currentState);
      }
      return left;
    }

    function parseRelational() {
      let left = parseAdditive();
      while (true) {
        const current = peek();
        if (!current || current.kind !== 'operator' || !['<', '<=', '>', '>='].includes(current.value)) break;
        const operatorSymbol = current.value;
        cursor++;
        const previous = left;
        const right = parseAdditive();
        if (operatorSymbol === '<') left = (currentState) => previous(currentState) < right(currentState);
        else if (operatorSymbol === '<=') left = (currentState) => previous(currentState) <= right(currentState);
        else if (operatorSymbol === '>') left = (currentState) => previous(currentState) > right(currentState);
        else left = (currentState) => previous(currentState) >= right(currentState);
      }
      return left;
    }

    function parseAdditive() {
      let left = parseMultiplicative();
      while (true) {
        const current = peek();
        if (!current || current.kind !== 'operator' || (current.value !== '+' && current.value !== '-')) break;
        const operatorSymbol = current.value;
        cursor++;
        const previous = left;
        const right = parseMultiplicative();
        left =
          operatorSymbol === '+'
            ? (currentState) => previous(currentState) + right(currentState)
            : (currentState) => previous(currentState) - right(currentState);
      }
      return left;
    }

    function parseMultiplicative() {
      let left = parseExponentiation();
      while (true) {
        const current = peek();
        if (!current || current.kind !== 'operator' || !['*', '/', '%'].includes(current.value)) break;
        const operatorSymbol = current.value;
        cursor++;
        const previous = left;
        const right = parseExponentiation();
        if (operatorSymbol === '*') left = (currentState) => previous(currentState) * right(currentState);
        else if (operatorSymbol === '/') left = (currentState) => previous(currentState) / right(currentState);
        else left = (currentState) => previous(currentState) % right(currentState);
      }
      return left;
    }

    function parseExponentiation() {
      const base = parseUnary();
      if (!matchOperator('**')) return base;
      const exponent = parseExponentiation();
      return (currentState) => base(currentState) ** exponent(currentState);
    }

    function parseUnary() {
      if (matchOperator('!')) {
        const operand = parseUnary();
        return (currentState) => !operand(currentState);
      }
      if (matchOperator('-')) {
        const operand = parseUnary();
        return (currentState) => -operand(currentState);
      }
      if (matchOperator('+')) {
        const operand = parseUnary();
        return (currentState) => +operand(currentState);
      }
      return parsePrimary();
    }

    function parseCallArguments() {
      expectOperator('(');
      const argumentEvaluators = [];
      if (!matchOperator(')')) {
        do {
          argumentEvaluators.push(parseTernary());
        } while (matchOperator(','));
        expectOperator(')');
      }
      return argumentEvaluators;
    }

    function parsePrimary() {
      const current = peek();
      if (!current) throw new Error('Unexpected end of challenge check.');
      if (current.kind === 'number' || current.kind === 'string') {
        cursor++;
        const literalValue = current.value;
        return () => literalValue;
      }
      if (matchOperator('(')) {
        const inner = parseTernary();
        expectOperator(')');
        return inner;
      }
      if (current.kind === 'identifier') {
        cursor++;
        if (current.value === 'true') return () => true;
        if (current.value === 'false') return () => false;
        if (current.value === 'null') return () => null;
        if (current.value === 'undefined') return () => undefined;
        if (current.value === 'state') {
          let propertyName;
          if (matchOperator('.')) {
            propertyName = expectIdentifier();
          } else if (matchOperator('[')) {
            const keyToken = peek();
            if (!keyToken || keyToken.kind !== 'string') throw new Error('Expected string key on state[...].');
            cursor++;
            propertyName = keyToken.value;
            expectOperator(']');
          } else {
            throw new Error('Expected property lookup on state.');
          }
          if (FORBIDDEN_STATE_KEYS.has(propertyName)) throw new Error('Forbidden state property.');
          return (currentState) =>
            Object.prototype.hasOwnProperty.call(currentState, propertyName) ? currentState[propertyName] : undefined;
        }
        if (current.value === 'Math') {
          expectOperator('.');
          const memberName = expectIdentifier();
          if (Object.prototype.hasOwnProperty.call(SAFE_MATH_CONSTANTS, memberName)) {
            const constantValue = SAFE_MATH_CONSTANTS[memberName];
            return () => constantValue;
          }
          if (!SAFE_MATH_CALLS.has(memberName)) throw new Error(`Unsupported Math.${memberName}`);
          const mathFunction = Math[memberName];
          const argumentEvaluators = parseCallArguments();
          return (currentState) => mathFunction(...argumentEvaluators.map((evaluateArg) => evaluateArg(currentState)));
        }
        if (current.value === 'Number') {
          expectOperator('.');
          const memberName = expectIdentifier();
          if (memberName !== 'isFinite') throw new Error(`Unsupported Number.${memberName}`);
          const argumentEvaluators = parseCallArguments();
          return (currentState) => Number.isFinite(argumentEvaluators[0] && argumentEvaluators[0](currentState));
        }
      }
      throw new Error('Unsupported token in challenge check.');
    }

    const evaluateRoot = parseTernary();
    if (cursor !== tokens.length) throw new Error('Trailing tokens in challenge check.');
    return evaluateRoot;
  }

  let challengeCheck = null;
  let challengeMet = false;
  if (config.challenge && config.challenge.check) {
    try {
      challengeCheck = compileChallengeExpression(config.challenge.check);
    } catch (error) {
      fail(new Error('The challenge check is not a valid condition: ' + error.message));
    }
  }
  function checkChallenge() {
    if (!challengeCheck || challengeMet || !engine) return;
    try {
      const engineState = typeof engine.state === 'function' ? engine.state() : {};
      /* the controls are the truth for param values, even if the engine reports stale ones */
      if (challengeCheck({ ...engineState, ...params })) {
        challengeMet = true;
        post({ type: 'challenge-met' });
      }
    } catch (error) {
      /* a check can throw while the engine is mid-way (e.g. state not ready); try again next change */
    }
  }

  /* ---------------- start ---------------- */
  /* Measure body height instead of documentElement.scrollHeight so compact engines can shrink below initial height. */
  const reportHeight = () => post({ type: 'resize', height: Math.ceil(document.body.getBoundingClientRect().height) });
  new ResizeObserver(reportHeight).observe(document.body);

  window.addEventListener('load', () => {
    guarded(() => {
      if (typeof window.createEngine !== 'function') throw new Error('The engine code did not define createEngine(root, params, kit).');
      engine = window.createEngine(stage, params, kit);
      if (!engine || typeof engine.update !== 'function') throw new Error('createEngine must return an object with update(params).');
      engine.update(params);
      buildControls();
      reportHeight();
      post({ type: 'ready' });
      checkChallenge(); /* Net-san's own setting might already meet it; that is fine */
    });
  });
})();
