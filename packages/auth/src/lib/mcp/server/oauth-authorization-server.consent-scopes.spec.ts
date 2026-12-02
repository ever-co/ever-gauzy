/**
 * This project's Jest setup compiles without `esModuleInterop`, so the server's default import of `escape-html` would
 * be undefined here: a stand-in escapes the same characters.
 */
jest.mock('escape-html', () => ({
	__esModule: true,
	default: (value: unknown) =>
		String(value).replace(
			/[&<>"']/g,
			(character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]
		)
}));

import { OAuth2AuthorizationServer } from './oauth-authorization-server';
import { oAuth2ClientManager } from './oauth-client-manager';

/**
 * The consent page asks the user to allow only what a consent grants: the requested scopes the client is registered
 * for, since the consent submission keeps no other. A request naming none of them is refused before any page.
 *
 * The server is built without its constructor (which mounts the whole Express app); only the collaborators the consent
 * page and the authorization endpoint touch are provided.
 */
describe('OAuth2AuthorizationServer consent — the scopes it asks the user to allow', () => {
	const client = {
		clientId: 'acme-assistant',
		clientName: 'Acme assistant',
		clientType: 'confidential',
		scopes: ['mcp.read', 'admin-console:read'],
		redirectUris: ['https://assistant.acme.example/callback']
	};
	const params = {
		response_type: 'code',
		client_id: 'acme-assistant',
		redirect_uri: 'https://assistant.acme.example/callback',
		state: 'state-42'
	};

	function build() {
		const server = Object.create(OAuth2AuthorizationServer.prototype) as any;
		Object.assign(server, {
			config: { loginEndpoint: '/oauth2/login', authorizationEndpoint: '/oauth2/authorize' },
			errorHandler: { handleStandardError: jest.fn(), handleOAuthRedirectError: jest.fn() },
			securityLogger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }
		});
		return server;
	}

	afterEach(() => jest.restoreAllMocks());

	it('lists the requested scopes the client is registered for, and no other', () => {
		const page: string = build().generateConsentForm(
			{ ...params, scope: 'mcp.read admin-console:read admin-console:write' },
			client,
			undefined,
			'csrf-token'
		);

		const listed = [...page.matchAll(/<div class="scope-name">([^<]*)<\/div>/g)].map((match) => match[1]);

		expect(listed).toEqual(['mcp.read', 'admin-console:read']);
		expect(page).toContain(
			'Read the jobs, dead letters, workers, queues and settings of the installation you operate'
		);
		expect(page).not.toContain('Run, pause and reschedule jobs');
	});

	it('refuses with invalid_scope, before any page, a request naming no scope the client is registered for', () => {
		const server = build();
		jest.spyOn(oAuth2ClientManager, 'getClient').mockReturnValue(client as never);
		jest.spyOn(oAuth2ClientManager, 'isValidRedirectUri').mockReturnValue(true);
		const res = { send: jest.fn(), redirect: jest.fn() };

		server.handleAuthorize({ query: { ...params, scope: 'admin-console:write' }, session: {} }, res);

		expect(server.errorHandler.handleOAuthRedirectError).toHaveBeenCalledWith(
			res,
			params.redirect_uri,
			'invalid_scope',
			'No permitted scopes requested',
			params.state,
			params.client_id
		);
		expect(res.send).not.toHaveBeenCalled();
		expect(res.redirect).not.toHaveBeenCalled();
	});
});
