#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { makeLocaleTemplate, validateLocalePack } from './locale_tools.mjs';

const [command, arg] = process.argv.slice(2);
try {
  if (command === 'template' && arg) {
    console.log(JSON.stringify(makeLocaleTemplate(arg), null, 2));
  } else if (command === 'check' && arg) {
    const pack = JSON.parse(await readFile(arg, 'utf8'));
    const errors = validateLocalePack(pack);
    if (errors.length) {
      console.error(errors.join('\n'));
      process.exitCode = 1;
    } else {
      console.log(`${pack.language}: клиентские строки и подсказки проверены`);
    }
  } else {
    console.error('Usage: node manage_locales.mjs template <uk|fa|it|es|pt|fr|de> | check <file>');
    process.exitCode = 2;
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
