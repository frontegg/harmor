import { HARmorOptions, HARmorRule } from '../types';
import HarmorBuilder from './builder';
import Crypto, { EncryptionOptions } from '../crypto';
import getValue = require('get-value')
import setValue = require('set-value')
import { Entry } from 'har-format';
import { secretValuePatterns } from './secretPatterns';

const redactedPlaceholderPattern = /^(_harmored_|\[harmored_[A-Za-z0-9]{32}\])$/;

export default class Harmor {
  rules: HARmorRule[];
  encryption: EncryptionOptions;

  private encrypted: [ string, string ][] = []

  static Builder() {
    return new HarmorBuilder()
  }

  constructor(options: HARmorOptions) {
    this.rules = options.rules;
    this.encryption = options.encryption;

    if (this.encryption.enabled && !this.encryption.password) {
      this.encryption.password = Crypto.generateRandomPassword()
    }
  }


  get shouldEncrypt() {
    return this.encryption.enabled
  }

  encrypt = (input: string) => {
    const key = Crypto.generateEntityName()
    this.encrypted.push([ key, input ]);
    return key
  }

  redact = (value: string): string => {
    if (redactedPlaceholderPattern.test(value)) {
      return value
    }
    return this.shouldEncrypt ? this.encrypt(value) : '_harmored_'
  }

  private redactSecretValues = (node: unknown): unknown => {
    if (typeof node === 'string') {
      return secretValuePatterns.reduce((text, pattern) => text.replace(pattern, (match) => this.redact(match)), node)
    }
    if (Array.isArray(node)) {
      return node.map(this.redactSecretValues)
    }
    if (node && typeof node === 'object') {
      return Object.fromEntries(Object.entries(node).map(([ key, value ]) => [ key, this.redactSecretValues(value) ]))
    }
    return node
  }

  sanitize = (input: string): string => {
    let content = input;
    const [ pathRules, regexRules ] = this.rules.reduce((acc, rule) => {
      if (rule.type === 'path') {
        acc[0].push(rule)
      } else {
        acc[1].push(rule)
      }
      return acc
    }, [ [], [] ])


    for (const rule of regexRules) {
      if (typeof rule.replacement === 'string') {
        content = content.replace(rule.selector, rule.replacement);
      } else {
        const replacement = rule.replacement;
        content = content.replace(rule.selector, (substring) => {
          const items = substring.split(rule.selector).slice(1, -1)
          return replacement(items, this)
        });
      }
    }


    const parsedContent = JSON.parse(content);
    const entries = parsedContent.log.entries;
    parsedContent.log.entries = entries.map((entry: Entry) => {
      let sanitizedEntry = entry
      for (const rule of pathRules) {
        const selectors = Object.keys(rule.selector);
        for (const path of selectors) {
          const replacement = rule.selector[path]
          if (path === '*') {
            sanitizedEntry = typeof replacement === 'function' ? replacement(sanitizedEntry, this) : replacement
          } else if (typeof replacement === 'function') {
            const value = getValue(sanitizedEntry, path)
            setValue(sanitizedEntry, path, replacement(value, this))
          } else {
            setValue(sanitizedEntry, path, replacement)
          }
        }
      }
      return sanitizedEntry
    });

    const jsonContent = this.redactSecretValues(parsedContent) as Record<string, unknown>


    if (this.shouldEncrypt) {
      jsonContent.harmor = Crypto.encrypt(JSON.stringify(this.encrypted), this.encryption.password)
    }

    return JSON.stringify(jsonContent, null, 2)
  }

}
