// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { HtmlSeoDetails } from './HtmlDetailComments';

it('renders approved overview and FAQ text without interpreting markup', () => {
  const content = renderToStaticMarkup(<HtmlSeoDetails
    item={{ authorName: 'Alice', category: 'games', seoDisplay: {
      overview: 'Study <planets> & stars',
      faqs: [{ question: 'Why <blue>?', answer: 'Oceans & ice' }],
    } }}
    title="Atlas" description="Author text"
  />);
  expect(content).toContain('Study &lt;planets&gt; &amp; stars');
  expect(content).toContain('Why &lt;blue&gt;?');
  expect(content).toContain('Oceans &amp; ice');
  expect(content).not.toContain('<planets>');
});

it('uses the standard content without an approved supplement', () => {
  const content = renderToStaticMarkup(<HtmlSeoDetails
    item={{ authorName: 'Alice', category: 'games' }} title="Atlas" description="Author text"
  />);
  expect(content).toContain('Author text');
  expect(content).toContain('How can I preview and remix Atlas HTML demo?');
  expect(content).toContain('How do I host and share my own HTML file for free?');
});
