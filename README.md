# Open Rung

Paste a DOI, a link or a title, and get the free, legal copy of a research paper if there is one.

Many papers behind a paywall also have a free copy posted by the author, a university or the publisher. Open Rung asks open scholarly indexes where it is. If there isn't one, it says so and helps you ask the author.

- **No server.** It is one HTML file and one script. Searches go straight from your browser to the indexes.
- **No account, tracking or third-party scripts.**
- **It does not unlock paywalls** and does not host papers.

## What you can paste

A DOI, or a link from most publishers, arXiv, bioRxiv, PubMed, PubMed Central, ScienceDirect, JSTOR, SSRN or the ACL Anthology. Titles work too.

You can link to a result with `?q=`, for example `?q=10.1038/nature12373`.

## Run it yourself

Put `index.html` and `app.js` on any static host. There is nothing to build.

## Where the answers come from

[OpenAlex](https://openalex.org), [Semantic Scholar](https://www.semanticscholar.org), [Europe PMC](https://europepmc.org) and [Crossref](https://www.crossref.org). They are occasionally wrong about what is free. OpenAlex also limits how many searches one connection can make in a day.

## License

MIT
