/**
 * 番剧页与条目页的 HTML 解析辅助（`parse5`）。
 *
 * 统一用 HTML5 规范的解析器建 DOM，不手写正则扫描 HTML 文本：属性顺序、单双引号、
 * 无引号属性、标签大小写、HTML 实体编码、注释与 `<script>` 里的文本都由解析器处理。
 * 遍历使用显式栈，避免恶意深层嵌套 HTML 在递归遍历时打爆调用栈。
 */
import { parse, type DefaultTreeAdapterMap } from 'parse5';

export type HtmlNode = DefaultTreeAdapterMap['node'];
export type HtmlElement = DefaultTreeAdapterMap['element'];
type HtmlTextNode = DefaultTreeAdapterMap['textNode'];
type HtmlDocument = DefaultTreeAdapterMap['document'];

/** 解析整页 HTML；解析器异常按取不到页面处理（返回 undefined） */
export function parseHtmlDocument(html: string): HtmlDocument | undefined {
	if (!html) {
		return void 0;
	}
	try {
		return parse(html);
	} catch {
		return void 0;
	}
}

function isElementNode(node: HtmlNode): node is HtmlElement {
	return 'tagName' in node;
}

function isTextNode(node: HtmlNode): node is HtmlTextNode {
	return node.nodeName === '#text';
}

/** 前序遍历所有元素（DOM 顺序）；`<template>` 内容不参与，注释/脚本文本不是元素 */
export function walkElements(root: HtmlNode, visit: (element: HtmlElement) => void): void {
	const stack: HtmlNode[] = [root];
	while (stack.length > 0) {
		const node = stack.pop()!;
		if (isElementNode(node)) {
			visit(node);
		}
		if ('childNodes' in node && Array.isArray(node.childNodes)) {
			for (let index = node.childNodes.length - 1; index >= 0; index--) {
				stack.push(node.childNodes[index]!);
			}
		}
	}
}

/** 取属性值；HTML 解析器已把属性名归一化为小写、属性值实体已解码 */
export function attributeOf(element: HtmlElement, name: string): string | undefined {
	for (const attribute of element.attrs) {
		if (attribute.name === name) {
			return attribute.value;
		}
	}
	return void 0;
}

export function classTokensOf(element: HtmlElement): string[] {
	const value = attributeOf(element, 'class');
	return value ? value.split(/\s+/).filter(Boolean) : [];
}

/** 元素的纯文本内容（含后代文本节点，按 DOM 顺序拼接；不含注释） */
export function textContentOf(node: HtmlNode): string {
	const chunks: string[] = [];
	const stack: HtmlNode[] = [node];
	while (stack.length > 0) {
		const current = stack.pop()!;
		if (isTextNode(current)) {
			chunks.push(current.value);
			continue;
		}
		if ('childNodes' in current && Array.isArray(current.childNodes)) {
			for (let index = current.childNodes.length - 1; index >= 0; index--) {
				stack.push(current.childNodes[index]!);
			}
		}
	}
	return chunks.join('');
}
