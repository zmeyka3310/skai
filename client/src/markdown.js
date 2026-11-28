import MarkdownIt from 'markdown-it';

const markdown = new MarkdownIt({ html: false, linkify: false, breaks: true })
  .disable(['link', 'image', 'autolink']);

export const renderAssistantMarkdown = (text) => markdown.render(text);
