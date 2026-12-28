/** Platform scope for the bounded, public Release workflow. Deep QA still covers all targets. */
const builds = [
  { os: 'windows-2022', target: '--win --x64', artifact: 'windows-x64' },
  { os: 'ubuntu-24.04', target: '--linux --x64', artifact: 'linux-x64' },
  { os: 'macos-15', target: '--mac --arm64', artifact: 'macos-arm64' },
  { os: 'macos-15-intel', target: '--mac --x64', artifact: 'macos-x64' },
];

export function releaseBuildMatrix(channel) {
  if (!['stable', 'beta', 'alpha'].includes(channel)) throw new Error('invalid release channel');
  return { include: channel === 'alpha' ? builds.slice(0, 2) : builds };
}

export function releasePlatforms(channel) {
  return releaseBuildMatrix(channel).include.map(({ artifact }) => artifact);
}
