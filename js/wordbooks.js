import { WORDBOOK } from './wordbook.js';
import { WORDBOOK_1A } from './wordbook-1a.js';

export const DEFAULT_BOOK_ID = 'hujiao_oxford_5a_v1';
export const WORDBOOKS = [WORDBOOK, WORDBOOK_1A];

export function getBook(bookId) {
  return WORDBOOKS.find(b => b.bookId === bookId) || WORDBOOK;
}

export function shortBookTitle(bookOrId) {
  const b = typeof bookOrId === 'string' ? getBook(bookOrId) : bookOrId;
  const m = String(b?.title || '').match(/[一二三四五六]年级[上下]册/);
  return m ? m[0] : (b?.title || '');
}