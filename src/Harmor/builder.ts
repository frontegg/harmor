import Harmor from './harmor';
import { HARmorPathRule, HARmorRule } from '../types';
import { EncryptionOptions } from '../crypto';
import { Content, Cookie, Entry, Header, PostData, QueryString } from 'har-format';
import setValue = require('set-value');
import { HARmorTemplate } from '../templates/types';
import {
  exactMatcher,
  matchAll,
  NameMatcher,
  prefixMatcher,
  redactContent,
  redactCookieHeaders,
  redactNameValues,
  redactPostData,
  redactUrl,
  redactUrlHeaders,
} from './redactors';
import { isSensitiveName } from './secretPatterns';

export default class HarmorBuilder {

  private rules: HARmorRule[] = []
  private encryptionOptions: EncryptionOptions = { enabled: false }

  /**
   * Enable encryption for all sanitized values.
   * @param password
   */
  encryption(password?: string) {
    this.encryptionOptions = {
      enabled: true,
      password: password ? `${password}` : undefined
    }
    return this
  }

  /**
   * Sanitize all JWT in the HAR file by encrypting algorithm and signature
   * parts or replacing them with `_harmored_` if encryption is disabled.
   */
  jwt() {
    this.rules.push({
      type: 'regex',
      selector: /(eyJ[a-zA-Z0-9-_]+)\.(eyJ[a-zA-Z0-9-_]+)\.([a-zA-Z0-9-_]+\b)/g,
      replacement: (value, { shouldEncrypt, encrypt }) => {
        if (shouldEncrypt) {
          const alg = encrypt(value[0])
          const signature = encrypt(value[2])
          return `${alg}.${value[1]}.${signature}`
        }
        return `_harmored_.${value[1]}._harmored_`
      },
    })
    return this
  }

  private headersRule(matcher: NameMatcher): HARmorPathRule {
    const armorFn = (headers: Header[], harmor: Harmor) => redactNameValues(headers, matcher, harmor.redact)
    return {
      type: 'path',
      selector: {
        'request.headers': armorFn,
        'response.headers': armorFn,
      },
    }
  }

  private cookiesRule(matcher: NameMatcher): HARmorPathRule {
    const cookieArmorFn = (cookies: Cookie[], harmor: Harmor) => redactNameValues(cookies, matcher, harmor.redact)
    const headerArmorFn = (headers: Header[], harmor: Harmor) => redactCookieHeaders(headers, matcher, harmor.redact)
    return {
      type: 'path',
      selector: {
        'request.cookies': cookieArmorFn,
        'response.cookies': cookieArmorFn,
        'request.headers': headerArmorFn,
        'response.headers': headerArmorFn,
      },
    }
  }

  private queryParamsRule(matcher: NameMatcher): HARmorPathRule {
    const urlArmorFn = (url: string, harmor: Harmor) => redactUrl(url, matcher, harmor.redact)
    const headerArmorFn = (headers: Header[], harmor: Harmor) => redactUrlHeaders(headers, matcher, harmor.redact)
    return {
      type: 'path',
      selector: {
        'request.queryString': (queryString: QueryString[], harmor: Harmor) => redactNameValues(queryString, matcher, harmor.redact),
        'request.url': urlArmorFn,
        'response.redirectURL': urlArmorFn,
        'request.headers': headerArmorFn,
        'response.headers': headerArmorFn,
      },
    }
  }

  private bodyRule(matcher: NameMatcher): HARmorPathRule {
    return {
      type: 'path',
      selector: {
        'request.postData': (postData: PostData, harmor: Harmor) => redactPostData(postData, matcher, harmor.redact),
        'response.content': (content: Content, harmor: Harmor) => redactContent(content, matcher, harmor.redact),
      },
    }
  }

  /**
   * Sanitize all cookies (cookie lists, Cookie and Set-Cookie headers).
   */
  allCookies() {
    this.rules.push(this.cookiesRule(matchAll))
    return this
  }

  /**
   * Sanitize cookies whose name starts with the given prefix (case-insensitive).
   * @param cookie - The name / prefix of the cookie to sanitize.
   */
  cookie(cookie: string) {
    this.rules.push(this.cookiesRule(prefixMatcher([ cookie ])))
    return this
  }

  /**
   * Sanitize all request and response headers.
   */
  allHeaders() {
    this.rules.push(this.headersRule(matchAll))
    return this
  }

  /**
   * Sanitize headers whose name starts with the given prefix (case-insensitive).
   * @param header - The name / prefix of the header to sanitize.
   */
  header(header: string) {
    this.rules.push(this.headersRule(prefixMatcher([ header ])))
    return this
  }

  /**
   * Sanitize all query parameters, including the ones in request / redirect / Location / Referer URLs.
   */
  allQueryParams() {
    this.rules.push(this.queryParamsRule(matchAll))
    return this
  }

  /**
   * Sanitize query parameters whose name starts with one of the given prefixes (case-insensitive).
   * @param params - The names / prefixes of the query parameters to sanitize.
   */
  queryParam(params: string[]) {
    this.rules.push(this.queryParamsRule(prefixMatcher(params)))
    return this
  }

  /**
   * Sanitize request / response body keys (JSON at any depth and URL-encoded forms, case-insensitive).
   * @param restrictedKeys - The name of the body keys to sanitize their value.
   */
  contentKey(restrictedKeys: string[]) {
    this.rules.push(this.bodyRule(exactMatcher(restrictedKeys)))
    return this
  }

  /**
   * Sanitize every header, cookie, query parameter and body key whose name looks sensitive
   * (password, secret, token, api key, session, authorization, ...).
   */
  sensitiveNames() {
    this.rules.push(
      this.headersRule(isSensitiveName),
      this.cookiesRule(isSensitiveName),
      this.queryParamsRule(isSensitiveName),
      this.bodyRule(isSensitiveName),
    )
    return this
  }

  /**
   * Sanitize all request / response (headers, cookies, queryParams, body) based on provided url path prefix.
   * @param urlPathPrefix - The url path prefix to sanitize.
   */
  byUrlPath(urlPathPrefix: string[]) {
    const redactedList = () => [ { name: '_harmored_', value: '_harmored_' } ]
    const replaceWithPlaceholder = () => '_harmored_'
    this.rules.push({
      type: 'path',
      selector: {
        '*': (entry: Entry) => {
          const { pathname } = new URL(entry?.request?.url)
          if (!urlPathPrefix.some(urlPath => pathname.startsWith(urlPath))) {
            return entry
          }
          setValue(entry, 'request.url', redactUrl(entry.request.url, matchAll, replaceWithPlaceholder))
          setValue(entry, 'request.cookies', redactedList(), { merge: false })
          setValue(entry, 'request.headers', redactedList(), { merge: false })
          setValue(entry, 'request.queryString', redactedList(), { merge: false })
          if (entry.request.postData) {
            setValue(entry, 'request.postData', { mimeType: entry.request.postData.mimeType, text: '_harmored_' }, { merge: false })
          }

          setValue(entry, 'response.redirectURL', redactUrl(entry.response?.redirectURL, matchAll, replaceWithPlaceholder))
          setValue(entry, 'response.cookies', redactedList(), { merge: false })
          setValue(entry, 'response.headers', redactedList(), { merge: false })
          setValue(entry, 'response.content.text', '_harmored_', { merge: false })
          return entry
        }
      },
    })
    return this
  }

  /**
   * Build the HARmor instance, which can be used to sanitize HAR files.
   */
  build() {
    return new Harmor({
      rules: this.rules,
      encryption: this.encryptionOptions
    })
  }


  fromTemplate = (result: HARmorTemplate): Harmor => {
    if (result.type === 'advanced') {
      return new Harmor(result)
    }

    if (result.encryption.enabled) {
      this.encryption(result.encryption.password)
    }

    this.sensitiveNames()

    if (result.allCookies) {
      this.allCookies()
    }
    if (result.cookies.length > 0) {
      result.cookies.forEach(cookie => this.cookie(cookie))
    }

    if (result.allHeaders) {
      this.allHeaders()
    }

    if (result.headers.length > 0) {
      result.headers.forEach(header => this.header(header))
    }

    if (result.allQueryParams) {
      this.allQueryParams()
    }

    if (result.queryParams.length > 0) {
      this.queryParam(result.queryParams)
    }

    if (result.jwt) {
      this.jwt()
    }

    if (result.contentKeys && result.contentKeys.length > 0) {
      this.contentKey(result.contentKeys)
    }

    if (result.urlPathPrefixes && result.urlPathPrefixes.length > 0) {
      this.byUrlPath(result.urlPathPrefixes)
    }

    return this.build();
  }


}
