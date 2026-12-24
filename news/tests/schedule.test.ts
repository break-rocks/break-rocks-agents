// schedule and unschedule against a scheduler played by the test: what they say is what the scheduler says after them.
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readCrontab, schedule, unschedule, type Run } from '../src/schedule.js';
import { tmpLaunch } from './helpers.js';

const fails = (stderr: string) => { throw Object.assign(new Error(`Command failed\n${stderr}`), { stderr, status: 1 }); };
const deps = (run: Run) => ({ run, userHome: mkdtempSync(join(tmpdir(), 'home-')), sleep: () => undefined });

describe('cron', () => {
  const cron = (over: { read?: () => string } = {}) => {
    const written: string[] = [];
    let tab: string | undefined;
    const run: Run = (_cmd, args, input) => {
      if (args[0] === '-l') return over.read ? over.read() : tab ?? fails('crontab: no crontab for me');
      written.push(input!);
      return tab = input!;
    };
    return { run, written };
  };

  it('no crontab yet: written, then removed; nothing left to remove is told', () => {
    const { run, written } = cron();
    const d = deps(run);
    const launch = tmpLaunch();
    expect(schedule(launch, '/h', { scheduler: 'cron', ...d })).toMatch(/^cron: /);
    expect(written[0]).toContain('# breakrocks-news:rocks.break.news.test');
    expect(unschedule(launch, '/h', { scheduler: 'cron', ...d })).toBe('cron: line removed');
    expect(unschedule(launch, '/h', { scheduler: 'cron', ...d })).toBe('cron: nothing scheduled');
    expect(written).toHaveLength(2);
  });

  it('a crontab that cannot be read is never written over', () => {
    const { run, written } = cron({ read: () => fails('crontab: you are not allowed to use this program') });
    expect(() => readCrontab(run)).toThrow(/could not be read, and was left as it is: crontab: you are not allowed/);
    expect(() => schedule(tmpLaunch(), '/h', { scheduler: 'cron', ...deps(run) })).toThrow(/left as it is/);
    expect(() => unschedule(tmpLaunch(), '/h', { scheduler: 'cron', ...deps(run) })).toThrow(/left as it is/);
    expect(written).toEqual([]);
  });
});

describe('launchd', () => {
  const launchd = (stubborn = false) => {
    let loaded = false;
    const run: Run = (_cmd, [action]) => {
      if (action === 'print') return loaded ? '' : fails('Could not find service');
      if (action === 'bootstrap') { loaded = true; return ''; }
      if (stubborn) return fails('Boot-out failed: 1: Operation not permitted');
      loaded = false;
      return '';
    };
    return run;
  };

  it('loads, then unloads and removes', () => {
    const d = deps(launchd());
    const launch = tmpLaunch();
    schedule(launch, '/h', { scheduler: 'launchd', ...d });
    expect(unschedule(launch, '/h', { scheduler: 'launchd', ...d })).toBe('launchd: rocks.break.news.test removed');
    expect(unschedule(launch, '/h', { scheduler: 'launchd', ...d })).toBe('launchd: nothing scheduled');
  });

  it('a job launchd still runs is never told removed, and its file stays', () => {
    const d = deps(launchd(true));
    const launch = tmpLaunch();
    schedule(launch, '/h', { scheduler: 'launchd', ...d });
    expect(() => unschedule(launch, '/h', { scheduler: 'launchd', ...d })).toThrow(/launchd still runs .*Operation not permitted/s);
    expect(existsSync(join(d.userHome, 'Library', 'LaunchAgents', 'rocks.break.news.test.plist'))).toBe(true);
  });
});

describe('systemd', () => {
  const systemd = (stubborn = false) => {
    let active = false;
    const run: Run = (_cmd, args) => {
      if (args.includes('enable')) active = true;
      if (args.includes('disable')) { if (stubborn) return fails('Failed to connect to bus'); active = false; }
      return args.includes('is-active') && !active ? fails('') : '';
    };
    return run;
  };

  it('enables, then removes; a timer that could not be disabled is never told removed', () => {
    const d = deps(systemd());
    const launch = tmpLaunch();
    schedule(launch, '/h', { scheduler: 'systemd', ...d });
    expect(unschedule(launch, '/h', { scheduler: 'systemd', ...d })).toBe('systemd: breakrocks-news-test removed');
    expect(unschedule(launch, '/h', { scheduler: 'systemd', ...d })).toBe('systemd: nothing scheduled');
    const s = deps(systemd(true));
    schedule(launch, '/h', { scheduler: 'systemd', ...s });
    expect(() => unschedule(launch, '/h', { scheduler: 'systemd', ...s })).toThrow(/Failed to connect to bus/);
    expect(existsSync(join(s.userHome, '.config', 'systemd', 'user', 'breakrocks-news-test.timer'))).toBe(true);
  });
});
