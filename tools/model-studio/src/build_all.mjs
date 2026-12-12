import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const SCRIPTS = [
  'build_wild_dog.mjs',
  'build_weak_wild_dog.mjs',
  'build_campus_tesla.mjs',
  'build_tower_princess.mjs',
  'build_tower_king.mjs',
  'build_disco_zombie.mjs',
  'build_pe_juggernaut.mjs',
  'build_archery_senior.mjs',
  'build_roller_charger.mjs',
  'build_club_drone.mjs',
  'build_hidden_spikes.mjs',
  'build_emp_pulse.mjs',
  'build_buyi_kennel.mjs',
  'build_buyi_wild_dog.mjs'
];

for (const script of SCRIPTS) {
  console.log(`\n=== Building ${script} ===`);
  execFileSync(process.execPath, [path.join(__dirname, script)], { stdio: 'inherit' });
}

console.log(`\nAll ${SCRIPTS.length} models built and verified successfully.`);
