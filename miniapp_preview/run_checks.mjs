#!/usr/bin/env node
// Шардированный быстрый прогон RAID-проверок на одной машине.
//
// Зачем: интеграционный набор — это 300+ полноценных JSDOM-загрузок собранной
// страницы, ~0.9 с каждая. Последовательно он идёт ~11 минут, и почти всё это
// время процесс ждёт таймеры и кадры теста, а не жжёт CPU. Поэтому тот же файл
// гоняется шардами (`RAID_SHARD=i/N`, как в CI) в нескольких процессах сразу.
//
//   node miniapp_preview/run_checks.mjs                  # unit + интеграция
//   node miniapp_preview/run_checks.mjs --jobs 3         # сколько процессов разом
//   node miniapp_preview/run_checks.mjs --integration-only
//   node miniapp_preview/run_checks.mjs --unit-only
//   node miniapp_preview/run_checks.mjs --filter 'seasonal'   # только подходящие тесты
//
// Код возврата — 1, если упал хотя бы один шард: локальная проверка не хуже CI.

import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { SMOKE_PATTERN } from './smoke_tests.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));

function parseArgs(argv) {
  const opts = { jobs: 0, shards: 6, unit: true, integration: true, filter: '', smoke: false, changed: false, changedScope: '', area: '' };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--jobs') opts.jobs = Number(argv[++i]) || 0;
    else if (arg === '--shards') opts.shards = Math.max(1, Number(argv[++i]) || 6);
    else if (arg === '--unit-only') opts.integration = false;
    else if (arg === '--integration-only') opts.unit = false;
    else if (arg === '--filter') opts.filter = String(argv[++i] || '');
    else if (arg === '--smoke') opts.smoke = true;
    else if (arg === '--changed' || arg.startsWith('--changed=')) {
      opts.changed = true;
      opts.changedScope = arg.includes('=') ? arg.split('=')[1] : '';
    }
    else if (arg === '--area') opts.area = String(argv[++i] || '');
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Неизвестный аргумент: ${arg}`);
  }
  // Процессы шардов почти не заняты CPU: тесты ждут таймеры, кадры и промисы.
  // Поэтому на двух ядрах три шарда идут быстрее двух, но за памятью следим.
  opts.jobs = Math.max(1, opts.jobs || Math.min(4, Math.max(2, availableParallelism())));
  // Smoke — это конкретный список тестов; он и есть фильтр, но не мешает
  // дополнительно сузить прогон через --filter.
  if (opts.smoke) opts.filter = opts.filter ? `(?=.*${SMOKE_PATTERN})(?=.*${opts.filter})` : SMOKE_PATTERN;
  return opts;
}

// Адресный прогон: какой исходник какими тестами покрыт.
//
// Правило простое и намеренно грубое — если в тесте встречается имя файла
// (`app_update`, `i18n`, `state_storage`...), тест считается привязанным к нему.
// Так правка в одном файле не требует гонять весь набор, а промахнуться мимо
// своего теста трудно: имя файла в тесте почти всегда упомянуто явно.
const FILE_HINTS = {
  'app_update.js': /app[- _]update|appUpdate|android\/release|apk/i,
  'i18n.js': /locali[sz]|i18n|language|язык/i,
  'locale_en.js': /locali[sz]|i18n|english|locale/i,
  'state_storage.js': /save|storage|сохранени|quota/i,
  'cloud_api.js': /cloud|облак|profile sync/i,
  'board_combat.js': /combat|бой|chain|orb|цепоч/i,
  'turn_resolution.js': /combat|turn|ход|defeat/i,
  'perf_settings.js': /perf|fx|эффект|quality|frame|кадр/i,
  'media_haptics.js': /haptic|вибро|vibrat/i,
  'modals_garage.js': /garage|гараж|wardrobe|гардероб|modal/i,
  'profile_visuals.js': /profile|профил|portrait|портрет|frame|рамк/i,
  'seasonal_event.js': /seasonal|advent|адвент|ёлка|tree|snow/i,
  'advent_cosmetics.js': /advent|cosmetic|frame|badge/i,
  'advent_cycle.js': /advent|cycle|сезон/i,
  'advent_packs.js': /advent|pack|набор/i,
  'advent_seasons.js': /advent|season/i,
  'tree_retire.js': /tree|ёлк|елк|retire/i,
  'dev_tools.js': /dev tools|debug gate|dev[- ]panel/i,
  'dev_clock.js': /dev tools|date shift|clock|время/i,
  'story_lore.js': /lore|story|истори/i,
  'skills_flow.js': /skill|навык/i,
  'pilot_callsigns.js': /callsign|позывн|pilot/i,
  'valentine_event.js': /valentine|валентин/i,
  'init_onboarding.js': /onboarding|#51|start|запуск/i,
  'config_data.js': /config|data|balance|баланс/i,
  'main.js': /build|standalone|bundle/i,
};

function gitChangedFiles(scope) {
  // По умолчанию — то, что правится прямо сейчас: последний коммит и дерево.
  // `--changed=pr` берёт всю ветку (перед пушем).
  const { execFileSync } = require('node:child_process');
  const out = [];
  const commands = scope === 'pr'
    ? [['diff', '--name-only', 'origin/main...HEAD']]
    : [['log', '-1', '--name-only', '--pretty=format:'], ['diff', '--name-only', 'HEAD'], ['diff', '--name-only', '--cached']];
  for (const args of commands) {
    try {
      out.push(...execFileSync('git', args, { cwd: HERE, encoding: 'utf8' }).split('\n'));
    } catch { /* нет такого ref — молча пропускаем */ }
  }
  return out.map(f => f.trim()).filter(Boolean);
}

function patternsFor(files, area) {
  const picks = [];
  if (area) picks.push(new RegExp(area, 'i'));
  for (const file of files) {
    const base = file.split('/').pop();
    if (FILE_HINTS[base]) picks.push(FILE_HINTS[base]);
  }
  return picks;
}

function runNodeTest({ name, file, shard, filter }) {
  const args = ['--test'];
  if (filter) args.push(`--test-name-pattern=${filter}`);
  args.push(file);
  const env = { ...process.env };
  if (shard) env.RAID_SHARD = shard;
  const started = Date.now();
  return new Promise(resolve => {
    const child = spawn(process.execPath, args, { cwd: HERE, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', chunk => { out += chunk; });
    child.stderr.on('data', chunk => { out += chunk; });
    child.on('close', code => resolve({ name, file, shard, code, out, ms: Date.now() - started }));
  });
}

// Пул: держим `jobs` процессов одновременно, результаты собираем по мере готовности.
async function runPool(tasks, jobs) {
  const results = [];
  let next = 0;
  const workers = Array.from({ length: Math.min(jobs, tasks.length) }, async () => {
    while (next < tasks.length) {
      const task = tasks[next++];
      const result = await runNodeTest(task);
      const mark = result.code === 0 ? 'ok  ' : 'FAIL';
      const summary = result.out.match(/^# (pass|fail) \d+/gm)?.map(s => s.replace(/^# /, '')).join(', ') || '';
      process.stdout.write(`  ${mark} ${result.name.padEnd(26)} ${String(Math.round(result.ms / 1000)).padStart(4)}s  ${summary}\n`);
      results.push(result);
    }
  });
  await Promise.all(workers);
  return results;
}

function failuresOf(result) {
  const lines = result.out.split('\n');
  const keep = [];
  for (const line of lines) {
    if (/^not ok /.test(line) || /^\s+(AssertionError|error:|location:)/.test(line)) keep.push(line);
  }
  return keep.slice(0, 12);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    process.stdout.write('node miniapp_preview/run_checks.mjs [--jobs N] [--shards N] [--smoke] [--unit-only|--integration-only] [--filter PATTERN]\n');
    return 0;
  }
  const started = Date.now();
  const tasks = [];
  if (opts.changed || opts.area) {
    const files = opts.changed ? gitChangedFiles(opts.changedScope) : [];
    const picks = patternsFor(files, opts.area);
    if (!picks.length) {
      process.stdout.write(`Нечего гонять: изменённые файлы не отнеслись ни к одной зоне (${files.join(', ') || 'пусто'}).\n`);
      return 0;
    }
    // Один общий шаблон: Node применяет его к имени каждого теста.
    opts.filter = picks.map(p => p.source).join('|');
    // Адресный прогон не делится на много шардов: тестов и так мало.
    opts.shards = 2;
    process.stdout.write(`Зона: ${picks.map(p => p.source).join(' | ')}\n`);
    if (files.length) process.stdout.write(`Изменено: ${files.join(', ')}\n`);
  }

  if (opts.unit) {
    // Unit-набор тоже шардируется: четыре процесса вместо одного.
    // Unit-набор целиком: он дешёвый и именно там живут правила, которые
    // ломаются от правок в косметике, ивентах и датах. В smoke он не сужается.
    for (let i = 1; i <= 4; i += 1) tasks.push({ name: `unit ${i}/4`, file: 'test.mjs', shard: `${i}/4`, filter: opts.smoke ? '' : opts.filter });
  }
  if (opts.integration) {
    for (let i = 1; i <= opts.shards; i += 1) {
      tasks.push({ name: `integration ${i}/${opts.shards}`, file: 'integration.test.cjs', shard: `${i}/${opts.shards}`, filter: opts.filter });
    }
  }
  const label = opts.smoke ? 'smoke' : opts.filter ? `фильтр «${opts.filter}»` : 'полный';
  process.stdout.write(`Прогон: ${label}, ${tasks.length} шардов, ${opts.jobs} параллельно\n`);
  const results = await runPool(tasks, opts.jobs);
  const failed = results.filter(r => r.code !== 0);
  const seconds = Math.round((Date.now() - started) / 1000);
  if (!failed.length) {
    process.stdout.write(`\nВсё зелёное за ${seconds}s\n`);
    return 0;
  }
  process.stdout.write(`\nУпало ${failed.length} из ${results.length} за ${seconds}s:\n`);
  for (const result of failed) {
    process.stdout.write(`\n--- ${result.name} (exit ${result.code}) ---\n`);
    for (const line of failuresOf(result)) process.stdout.write(`${line}\n`);
  }
  // Подсказка: точечный прогон того же теста в один процесс.
  process.stdout.write('\nОдин шард целиком: RAID_SHARD=1/1 node --test integration.test.cjs\n');
  return 1;
}

main().then(code => { process.exitCode = code; }).catch(error => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
