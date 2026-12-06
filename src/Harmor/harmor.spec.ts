import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Har } from 'har-format';
import Harmor from './index';
import Crypto from '../crypto';
import fronteggTemplate from '../templates/frontegg';
import { HARmorTemplate } from '../templates/types';

const plantedSecretsHar = readFileSync(join(__dirname, '__fixtures__/planted-secrets.har'), 'utf8');
const repositoryTemplate = JSON.parse(readFileSync(join(__dirname, '../../harmor.template.json'), 'utf8'));

const fakeJwtPayload = 'eyJzdWIiOiJmYWtlLXVzZXIifQ';

const plantedSecrets: [ string, string ][] = [
  [ 'query param in request.url', 'FAKE_QUERY_CODE_0001' ],
  [ 'mixed-case query param name', 'FAKE_SAML_RESPONSE_0002' ],
  [ 'token in URL fragment', 'FAKE_FRAGMENT_TOKEN_0003' ],
  [ 'Authorization header', 'FAKE_BEARER_TOKEN_0004' ],
  [ 'header matched by prefix', 'FAKE_PREFIX_HEADER_0005' ],
  [ 'exact cookie name in Cookie header and request.cookies', 'FAKE_EXACT_COOKIE_0006' ],
  [ 'cookie matched by prefix', 'FAKE_PREFIX_COOKIE_0007' ],
  [ 'token in Referer URL', 'FAKE_REFERER_TOKEN_0008' ],
  [ 'API key header not in the template', 'FAKE_API_KEY_HEADER_0009' ],
  [ 'redirectURL and Location header', 'FAKE_REDIRECT_CODE_0010' ],
  [ 'Set-Cookie header', 'FAKE_SET_COOKIE_0011' ],
  [ 'response.cookies', 'FAKE_RESPONSE_COOKIE_0012' ],
  [ 'URL-encoded body secret', 'FAKE_FORM_SECRET_0013' ],
  [ 'URL-encoded body password', 'FAKE_FORM_PASSWORD_0014' ],
  [ 'JSON body with charset in mime type', 'FAKE_JSON_ACCESS_TOKEN_0015' ],
  [ 'nested JSON key not in the template', 'FAKE_NESTED_API_KEY_0016' ],
  [ 'JWT signature in body text', 'FAKE_JWT_SIGNATURE_0017' ],
];

const nonSensitiveValues = [ 'page=2', 'theme=dark', 'lang=en', 'Test User', 'grant_type=authorization_code', 'application/json' ];

const sanitizeWithTemplate = (template: HARmorTemplate): string =>
  Harmor.Builder().fromTemplate(template).sanitize(plantedSecretsHar);

const harWithResponseText = (text: string): string => JSON.stringify({
  log: {
    version: '1.2',
    creator: { name: 'harmor-test', version: '0.0.0' },
    entries: [ {
      request: { method: 'GET', url: 'https://app.example.test/page', headers: [], queryString: [], cookies: [] },
      response: { status: 200, headers: [], cookies: [], content: { size: 0, mimeType: 'text/plain', text } },
    } ],
  },
});

const templates: [ string, HARmorTemplate ][] = [
  [ 'harmor.template.json', { type: 'basic', ...repositoryTemplate } ],
  [ 'frontegg', { type: 'basic', ...fronteggTemplate } ],
];

describe.each(templates)('sanitize with the %s template', (_templateName, template) => {
  const output = sanitizeWithTemplate(template);

  it.each(plantedSecrets)('redacts %s', (_caseName, secret) => {
    expect(output).not.toContain(secret);
  });

  it('keeps non-sensitive values', () => {
    nonSensitiveValues.forEach(value => expect(output).toContain(value));
  });

  it('keeps the JWT payload readable when only the signature is redacted', () => {
    expect(output).toContain(`_harmored_.${fakeJwtPayload}._harmored_`);
  });

  it('keeps the HAR structure valid', () => {
    const har: Har = JSON.parse(output);
    har.log.entries.forEach(entry => {
      expect(Array.isArray(entry.request.headers)).toBe(true);
      expect(Array.isArray(entry.response.cookies)).toBe(true);
    });
  });
});

describe('sanitize by url path prefix', () => {
  it('redacts the request body and response content of a matching path', () => {
    const output = sanitizeWithTemplate({ type: 'basic', ...fronteggTemplate });

    expect(output).not.toContain('FAKE_URL_PATH_BODY_0018');
    expect(output).not.toContain('FAKE_URL_PATH_RESPONSE_0019');
  });

  it('still applies the rules added after it', () => {
    const builder = Harmor.Builder();
    builder.byUrlPath([ '/unrelated-path' ]);
    builder.header('x-frontegg-');

    const output = builder.build().sanitize(plantedSecretsHar);

    expect(output).not.toContain('FAKE_PREFIX_HEADER_0005');
  });
});

describe('sanitize with encryption', () => {
  const password = 'test-only-password-0000';

  it('removes every planted secret and stores it in the encrypted block', () => {
    const template: HARmorTemplate = { type: 'basic', ...repositoryTemplate, encryption: { enabled: true, password } };

    const output = JSON.parse(sanitizeWithTemplate(template));
    const decryptedValues = Crypto.decrypt(output.harmor, password);
    delete output.harmor;
    const outputWithoutEncryptedBlock = JSON.stringify(output);

    plantedSecrets.forEach(([ , secret ]) => {
      expect(outputWithoutEncryptedBlock).not.toContain(secret);
      expect(decryptedValues).toContain(secret);
    });
  });

  it('redacts Cookie and Set-Cookie headers with allCookies', () => {
    const output = Harmor.Builder().encryption(password).allCookies().build().sanitize(plantedSecretsHar);

    expect(output).not.toContain('theme=dark');
    expect(output).not.toContain('FAKE_SET_COOKIE_0011');
  });
});

describe('sanitize with all headers', () => {
  it('replaces every header value and keeps the header list', () => {
    const har: Har = JSON.parse(Harmor.Builder().allHeaders().build().sanitize(plantedSecretsHar));

    const requestHeaders = har.log.entries[0].request.headers;
    expect(requestHeaders.map(header => header.name)).toContain('X-Frontegg-Trace');
    requestHeaders.forEach(header => expect(header.value).toBe('_harmored_'));
  });
});

describe('sanitize secret values by pattern', () => {
  const fakeGitHubToken = 'gh' + 'p_' + 'f'.repeat(36);
  const fakeNpmToken = 'np' + 'm_' + 'f'.repeat(36);
  const fakeAwsKeyId = 'AKIA' + 'FAKEFAKEFAKEFAKE';
  const fakeSlackToken = 'xo' + 'xb-' + 'fake-fake-fake';
  const fakeStripeKey = 'sk' + '_live_' + 'f'.repeat(24);
  const fakeGoogleKey = 'AI' + 'za' + 'f'.repeat(35);

  const secretValues: [ string, string, string ][] = [
    [ 'JWT', `eyJhbGciOiJIUzI1NiJ9.${fakeJwtPayload}.fake-signature`, 'fake-signature' ],
    [ 'JWE-style token', 'eyJhbGciOiJSU0EtT0FFUCJ9.fake-encrypted-key.fake-iv.fake-ciphertext.fake-tag', 'fake-encrypted-key' ],
    [ 'Bearer token', 'Bearer fake-opaque-access-token-value', 'fake-opaque-access-token-value' ],
    [ 'private key', [ '-----BEGIN ' + 'PRIVATE KEY-----', 'fake-key-material', '-----END ' + 'PRIVATE KEY-----' ].join('\n'), 'fake-key-material' ],
    [ 'AWS access key id', fakeAwsKeyId, fakeAwsKeyId ],
    [ 'GitHub token', fakeGitHubToken, fakeGitHubToken ],
    [ 'npm token', fakeNpmToken, fakeNpmToken ],
    [ 'Slack token', fakeSlackToken, fakeSlackToken ],
    [ 'Stripe key', fakeStripeKey, fakeStripeKey ],
    [ 'Google API key', fakeGoogleKey, fakeGoogleKey ],
  ];

  it.each(secretValues)('redacts a %s anywhere in the text, even without rules', (_caseName, secretText, secretPart) => {
    const output = Harmor.Builder().build().sanitize(harWithResponseText(`before ${secretText} after`));

    expect(output).not.toContain(secretPart);
    expect(output).toContain('before ');
    expect(output).toContain(' after');
  });
});
