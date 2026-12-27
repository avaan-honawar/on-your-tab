# Put it online

The whole website is the `site/` folder. It is plain files, so any static host works, as
long as it uses https and lets other sites read the files (`Access-Control-Allow-Origin:
*`). GitHub Pages does both.

These steps were tried on a local copy: the folder that step 3 publishes was served from a
sub-folder, as GitHub Pages would, and the official checker passed it.

## With GitHub Pages

**1.** On GitHub, create a new, empty, public repository called `on-your-tab`.

**2.** In this folder, connect it and send the code:

```bash
git remote add origin https://github.com/avaan-honawar/on-your-tab.git
```

```bash
git push -u origin main
```

**3.** Publish the `site/` folder as its own branch:

```bash
git subtree push --prefix site origin gh-pages
```

**4.** On GitHub, open the repository's **Settings**, then **Pages**. Under *Build and
deployment* choose **Deploy from a branch**, then the branch `gh-pages` and the folder
`/ (root)`, and save. It takes a minute or two.

**5.** Open <https://avaan-honawar.github.io/on-your-tab/>.

After a later change, commit it, then repeat the `git push` and step 3.

## Check it the way the judges do

In a copy of the [official repository](https://github.com/cognizant-ai-labs/agentic-web):

```bash
node conformance/check_site.mjs https://avaan-honawar.github.io/on-your-tab/
```

The last line should say `Result: PASS`. Without a key it skips one step: sending a single
real request to an AI model. The judges have a key, so it is worth trying with yours. This
asks for the key without showing it or saving it in the shell's history:

```bash
read -rs CONFORMANCE_OTARI_API_KEY && export CONFORMANCE_OTARI_API_KEY
```

Then run the check again. It should cost well under a cent. Close the terminal afterwards.

## A different address

The address is written in one place. This puts it everywhere and rebuilds the files:

```bash
node tools/build.mjs --address https://example.org/on-your-tab/
```

## Look at these on the live page

- The simulation at the top runs, and stops at 4.75¢ with the limit at 5¢.
- The price check answers for **Rayo** and shows today's date as the source of the price.
- In the assistant section, a sample question works without a key.
- Sharing the address in a chat shows the picture `og.png`.
