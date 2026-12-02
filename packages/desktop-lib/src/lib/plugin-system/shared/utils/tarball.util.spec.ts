import { mkdir, mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import * as path from 'path';
import * as tar from 'tar';
import { TarballUtil } from './tarball.util';

jest.mock('@gauzy/desktop-core', () => ({
	logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() }
}));

// `NpmDownloadStrategy` installs a plugin by extracting its npm tarball and reading `manifest.json` from the directory
// `extractTarball()` answers, so that directory must exist, with every file in it, when the promise resolves.
describe('TarballUtil.extractTarball (tar 8)', () => {
	let work: string;
	let source: string;

	beforeEach(async () => {
		work = await mkdtemp(path.join(tmpdir(), 'gauzy-tarball-'));
		source = path.join(work, 'source');
		await mkdir(path.join(source, 'package', 'dist'), { recursive: true });
		await writeFile(path.join(source, 'package', 'manifest.json'), '{"name":"plugin"}');
		await writeFile(path.join(source, 'package', 'dist', 'index.js'), 'module.exports = 1;');
	});

	afterEach(async () => {
		await rm(work, { recursive: true, force: true });
	});

	async function extract(archive: string): Promise<string> {
		const target = path.join(work, 'out');
		await mkdir(target, { recursive: true });
		return new TarballUtil({}).extractTarball(archive, target);
	}

	async function expectPluginIn(directory: string): Promise<void> {
		expect(directory).toBe(path.join(work, 'out', 'package'));
		await expect(readFile(path.join(directory, 'manifest.json'), 'utf8')).resolves.toBe('{"name":"plugin"}');
		await expect(readFile(path.join(directory, 'dist', 'index.js'), 'utf8')).resolves.toBe('module.exports = 1;');
	}

	it('answers the package directory of an npm-style archive, which lists files only', async () => {
		const archive = path.join(work, 'npm-style.tgz');
		await tar.create({ file: archive, gzip: true, cwd: source, portable: true }, [
			'package/manifest.json',
			'package/dist/index.js'
		]);

		await expectPluginIn(await extract(archive));
	});

	it('answers the package directory of an archive that lists the directory first', async () => {
		const archive = path.join(work, 'directory-first.tgz');
		await tar.create({ file: archive, gzip: true, cwd: source, portable: true }, ['package']);

		await expectPluginIn(await extract(archive));
	});

	it('skips a leading "./" in the entry paths', async () => {
		const archive = path.join(work, 'dot-slash.tgz');
		await tar.create({ file: archive, gzip: true, cwd: source, portable: true }, ['./package']);

		await expectPluginIn(await extract(archive));
	});

	it('rejects an archive it cannot read', async () => {
		const archive = path.join(work, 'corrupt.tgz');
		await writeFile(archive, 'not a tarball');

		await expect(extract(archive)).rejects.toThrow();
	});

	describe('top-level directory of an entry path', () => {
		const topLevelDirectory = (entryPath: string | undefined): string | null =>
			(TarballUtil as unknown as { topLevelDirectory(p: string | undefined): string | null }).topLevelDirectory(
				entryPath
			);

		it('splits on "/" only: a "\\" is part of the member name', () => {
			expect(topLevelDirectory('package/manifest.json')).toBe('package');
			expect(topLevelDirectory('plugin\\dir/file.js')).toBe('plugin\\dir');
		});

		it('skips the leading "/" and "./" parts tar strips only after onEntry', () => {
			expect(topLevelDirectory('/package/manifest.json')).toBe('package');
			expect(topLevelDirectory('./package/manifest.json')).toBe('package');
			expect(topLevelDirectory('.//package/manifest.json')).toBe('package');
		});

		it('answers null for an empty path', () => {
			expect(topLevelDirectory('')).toBeNull();
			expect(topLevelDirectory(undefined)).toBeNull();
			expect(topLevelDirectory('./')).toBeNull();
		});
	});
});
