module.exports = {
	displayName: 'plugin-docs',
	preset: '../../../jest.preset.js',
	testEnvironment: 'node',
	transform: {
		'^.+\\.[tj]s$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }]
	},
	moduleFileExtensions: ['ts', 'js', 'html'],
	// The extraction fixtures parse real files (xlsx, pdf, docx, ...). On a loaded CI node two xlsx cases took more
	// than Jest's 5 s default and failed (release #13's stage run, where the file took 2995 s in all); locally the
	// xlsx extraction takes milliseconds and they pass. This is the default for every test and hook of this project.
	testTimeout: 60_000,
	coverageDirectory: '../../../coverage/packages/plugins/docs'
};
