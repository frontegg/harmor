import { Content, Header, Param, PostDataCommon } from 'har-format';

export type NameMatcher = (name: string) => boolean;
export type Redact = (value: string) => string;

type NameValue = { name: string; value?: string };

type HarPostData = PostDataCommon & { params?: Param[]; text?: string };

const urlHeaderNames = [ 'location', 'referer', 'content-location' ];

export const matchAll: NameMatcher = () => true;

export const prefixMatcher = (prefixes: string[]): NameMatcher => {
  const lowerCasePrefixes = prefixes.map(prefix => prefix.toLowerCase());
  return (name) => lowerCasePrefixes.some(prefix => name.toLowerCase().startsWith(prefix));
};

export const exactMatcher = (names: string[]): NameMatcher => {
  const lowerCaseNames = names.map(name => name.toLowerCase());
  return (name) => lowerCaseNames.includes(name.toLowerCase());
};

const decodeName = (name: string): string => {
  try {
    return decodeURIComponent(name.replace(/\+/g, ' ')).trim();
  } catch {
    return name.trim();
  }
};

const splitOnce = (text: string, separator: string): [ string, string | undefined ] => {
  const separatorIndex = text.indexOf(separator);
  if (separatorIndex === -1) {
    return [ text, undefined ];
  }
  return [ text.slice(0, separatorIndex), text.slice(separatorIndex + 1) ];
};

const redactPair = (pair: string, matcher: NameMatcher, redact: Redact): string => {
  const [ name, value ] = splitOnce(pair, '=');
  if (!value || !matcher(decodeName(name))) {
    return pair;
  }
  return `${name}=${redact(value)}`;
};

const redactPairs = (text: string, separator: string, matcher: NameMatcher, redact: Redact): string =>
  text.split(separator).map(pair => redactPair(pair, matcher, redact)).join(separator);

export const redactNameValues = <T extends NameValue>(items: T[] | undefined, matcher: NameMatcher, redact: Redact): T[] | undefined =>
  items?.map(item => {
    if (typeof item.value !== 'string' || !matcher(item.name)) {
      return item;
    }
    return { ...item, value: redact(item.value) };
  });

export const redactUrl = (url: string | undefined, matcher: NameMatcher, redact: Redact): string | undefined => {
  if (!url) {
    return url;
  }
  const [ urlWithoutFragment, fragment ] = splitOnce(url, '#');
  const [ base, query ] = splitOnce(urlWithoutFragment, '?');
  const redactedQuery = query === undefined ? '' : `?${redactPairs(query, '&', matcher, redact)}`;
  const redactedFragment = fragment === undefined ? '' : `#${redactPairs(fragment, '&', matcher, redact)}`;
  return `${base}${redactedQuery}${redactedFragment}`;
};

const redactSetCookieValue = (value: string, matcher: NameMatcher, redact: Redact): string =>
  value.split('\n').map(line => {
    const [ cookie, attributes ] = splitOnce(line, ';');
    const redactedCookie = redactPair(cookie, matcher, redact);
    return attributes === undefined ? redactedCookie : `${redactedCookie};${attributes}`;
  }).join('\n');

export const redactCookieHeaders = (headers: Header[] | undefined, matcher: NameMatcher, redact: Redact): Header[] | undefined =>
  headers?.map(header => {
    const headerName = header.name.toLowerCase();
    if (headerName === 'cookie') {
      return { ...header, value: redactPairs(header.value, ';', matcher, redact) };
    }
    if (headerName === 'set-cookie') {
      return { ...header, value: redactSetCookieValue(header.value, matcher, redact) };
    }
    return header;
  });

export const redactUrlHeaders = (headers: Header[] | undefined, matcher: NameMatcher, redact: Redact): Header[] | undefined =>
  headers?.map(header => {
    if (!urlHeaderNames.includes(header.name.toLowerCase())) {
      return header;
    }
    return { ...header, value: redactUrl(header.value, matcher, redact) };
  });

const redactJson = (text: string, matcher: NameMatcher, redact: Redact): string => {
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(text);
  } catch {
    return text;
  }
  let hasRedactedValue = false;
  const redactedJson = JSON.stringify(parsedJson, (key: string, value: unknown) => {
    if (!key || value === null || value === undefined || !matcher(key)) {
      return value;
    }
    hasRedactedValue = true;
    return redact(typeof value === 'string' ? value : JSON.stringify(value));
  });
  return hasRedactedValue ? redactedJson : text;
};

const redactBodyText = (text: string | undefined, mimeType: string | undefined, matcher: NameMatcher, redact: Redact): string | undefined => {
  if (!text) {
    return text;
  }
  if (/^\s*[[{]/.test(text)) {
    return redactJson(text, matcher, redact);
  }
  if (/application\/x-www-form-urlencoded/i.test(mimeType ?? '')) {
    return redactPairs(text, '&', matcher, redact);
  }
  return text;
};

export const redactPostData = (postData: HarPostData | undefined, matcher: NameMatcher, redact: Redact): HarPostData | undefined => {
  if (!postData) {
    return postData;
  }
  return {
    ...postData,
    params: redactNameValues(postData.params, matcher, redact),
    text: redactBodyText(postData.text, postData.mimeType, matcher, redact),
  };
};

export const redactContent = (content: Content | undefined, matcher: NameMatcher, redact: Redact): Content | undefined => {
  if (!content || content.encoding === 'base64') {
    return content;
  }
  return { ...content, text: redactBodyText(content.text, content.mimeType, matcher, redact) };
};
