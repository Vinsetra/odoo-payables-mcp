# odoo-payables-mcp

An MCP server for the payables side of Odoo 19 and 20. An AI client such as Claude Code, Claude Desktop or Cursor can look up purchase orders and vendor bills, see what is owed, and check a supplier invoice, or a draft bill that is already in Odoo, against its order and receipts.

It only reads: no tool creates or changes anything in Odoo.

Ask, for example:

- "Check this invoice against order P00058." (with the PDF in the chat)
- "Check the drafts from Harrowgate Rotor Works that wait in Odoo."
- "Which orders wait for a bill?"
- "What do we owe Harrowgate Rotor Works, and how much of it is late?"

## The check

The client reads the invoice and passes its values to `check_vendor_invoice`. The rules are ordinary code, not a model: the same values, compared with the same records in Odoo, always get the same answer. The reading is done by the client, though, and a value it misread gives a wrong answer that looks right. So it is told to show you the values it passed; compare them with the paper.

For an invoice with a price rise and a delivery billed twice:

```json
{
  "clean": false,
  "findings": [
    { "code": "quantity", "line": "HRW-28", "message": "HRW-28: billed 200, left to bill 50 (billed on received quantities: ordered 200, received 200, billed before 150)." },
    { "code": "price", "line": "PRP-1555", "message": "PRP-1555: billed at 6.45, ordered at 6.2 before tax: 4.0 % higher, more than the allowed 0.5 %." }
  ]
}
```

| Finding | When |
|---|---|
| `duplicate` | the number is already on a bill of this supplier, drafts included and cancelled bills not; spaces, dashes, slashes, a №, letter case, zeros in front and look-alike Cyrillic or Greek letters do not matter, nor does an O read for a 0, or an l or I for a 1, beside other digits. So 10/1 and 101 count as one number, and the message shows how the number is written in Odoo. A number that was misread in this way is not recognised when no digit is left in its group, such as 2026-IO for 2026-10, when its zeros in front are left out as well, or when the dash, slash or space beside a letter I or O is left out as well, as in SI-1001 or 1187/IT. The message has the date of that bill, because some suppliers start their numbers again every year |
| `duplicate_not_checked` | the supplier has more than 20,000 bills, so their numbers were not compared |
| `supplier` | the name on the invoice is not the name of the supplier in Odoo; accents, umlauts written out (Mueller for Müller) and punctuation do not matter, nor does a usual legal form, such as Ltd or GmbH, that is missing or stands on the other side of the name |
| `order_not_confirmed` | the order is a request, waits for approval or is cancelled |
| `currency`, `future_date` | another currency than on the order; a date that has not come yet |
| `total` | the lines do not add up to the printed total before tax, or the amount of a line is not its quantity times its price, by more than rounding explains |
| `not_ordered` | no line of the order has this code or exactly this name |
| `bill_without_order` | since the order was made, a bill of this supplier was entered with a line that is linked to no order and has a product of this invoice, or has no product while the bill has the same total before tax; or a bill of this order was turned into a receipt. Odoo does not count either as billed, so the message names it, and comes back until that is put right in Odoo, for example by a credit note for all of it. When a bill is turned into a receipt, or back, Odoo changes its count only once that is confirmed |
| `order_line_unclear` | the product is on several lines of the order |
| `quantity` | more than what is left to bill, or more in all than was ordered; several lines of one product are added up; or a credit for goods billed too much takes back only a part of them |
| `price` | the price, or the amount of the line, is further from the order than the tolerance, 0.5 % unless you set another; or the order has no price for it, because its ordered quantity is 0 |
| `reduction` | the order has a discount line, a line of returned goods that have already left or a deposit billed before, and the invoice does not take it off in full; or the invoice takes off something the order does not have |

What is left to bill follows the product's own setting in Odoo: *On received quantities* counts receipts, *On ordered quantities* (usual for services) counts the order. Prices are compared before tax and after the discount, also when the order shows prices with tax. A product is found by your internal reference, by the supplier's own code or name for it from the *Purchase* tab, or by its exact name. A discount, a deposit or a credit for returned goods on the invoice is a line with an amount below zero, and it is found by its amount when its name differs.

Each invoice is compared with what is in Odoo at that moment, so check it before you enter its bill: afterwards its own bill is found as a duplicate. A draft that is already in Odoo is checked by [`check_draft_bill`](#a-draft-that-is-already-in-odoo) instead. When a supplier sends several invoices for one order, enter the bill of the first before you check the second, and enter it from the order: tick the order in the list *Purchase Orders* and press *Create Bills*, press *Upload Bill* on the order itself, or choose the order in *Auto-Complete* on a bill that has no lines yet. A bill typed in by hand is not counted on the order.

A clean result means that none of these differences was found. It approves nothing.

## A draft that is already in Odoo

`check_draft_bill` takes the id of a draft bill, whoever entered it: a person or a program. `list_vendor_bills` returns the id, and it is also the number at the end of the address when the draft is open in the browser. The tool follows the links from the lines of the draft to the orders and compares each order by the rules of [the check](#the-check). The draft itself is left out of what is billed and of the numbers already in Odoo, so it is no duplicate of itself. The rules are the same code, and these findings come on top or mean something else here:

| Finding | When |
|---|---|
| `no_number`, `no_date` | the bill reference or the invoice date is empty. Without a number nobody looked for a duplicate |
| `no_order` | no line with an amount is linked to an order, so quantities and prices were not compared |
| `line_without_order` | a line stands beside linked ones without a link of its own, and Odoo does not count it as billed |
| `product` | a line has another product than the line of the order it is linked to, or none |
| `supplier` | the draft has no vendor, or the vendor of the draft is not the one of the order |
| `total` | the lines do not add up to the total before tax, for example because of a cash rounding |
| `unit` | a line counts in another unit than the order, so its quantity and price were not compared |
| `deposit` | the draft bills a deposit, and the order does not tell what was agreed |
| `no_lines` | no line has an amount, and none has a product and a quantity |

It reads Odoo and never the invoice. A price typed in wrong is found when it differs from the order; a wrong date or a wrong digit in the number is not. Compare the draft with the paper before you post it.

After *Reverse and Create Invoice* the new draft bears the number of the bill it replaces, and is a `duplicate` of it. Lines that *Bill Matching* > *Add to Purchase Order* put on an order out of the draft itself have their quantity and price from the draft, so a wrong price on them is not found, and a wrong quantity only when it is billed by what was received.

## Tools

| Tool | What it returns |
|---|---|
| `check_vendor_invoice` | the differences between an invoice and its order |
| `check_draft_bill` | the differences between a draft bill in Odoo and the orders it is linked to |
| `list_purchase_orders` | orders by supplier and billing state, the last one entered first, up to 50 at a time |
| `get_purchase_order` | one order: units, ordered, received, billed and left to bill, prices, what is still to be taken off |
| `list_vendor_bills` | bills and credit notes with the orders they are linked to: draft, open, overdue, paid, up to 50 at a time |
| `payables_aging` | open bills less open credit notes, split by days past due: the totals of each currency, and the 50 suppliers owed most in it, up to 200 on request; `payment_entered` is the part with a payment entered and not yet booked |
| `find_contract_terms` | sections of the supplier's contract closest to a question, word for word; only with a [folder of contracts](#contract-terms) |

A bill counts as open while an amount is left to pay on it, and as paid when nothing is, also when a credit note settled it. With the Accounting app of a paid plan Odoo shows a bill as *In Payment* until its payment is matched with the bank, and `payment` says `in_payment`. Its full amount stays open and it counts as open, unless the bank journal has an account under *Outstanding Payments accounts*: then nothing is left to pay on it, and it counts as paid. The date of an order is the day it was confirmed, and its deadline when it never was. A negative `left_to_bill` means that more was billed than ordered, that the bill came before the delivery, that goods were sent back after they were billed and a credit is due, or that a deposit or a line of returned goods is still to be taken off. `to_take_off` is the amount before tax that the next bills still have to take off for a discount, a deposit or returned goods.

A supplier is found by a part of the name; the name of a contact stands for the whole company. When nobody in Odoo has that name, the answer is an error and not an empty list.

Names of products and units come in the language of the user whose key it is. Give that user the language your suppliers see on your orders: an invoice line without a code is found by its exact name, or by the supplier's own name for the product.

## Set up

You need an Odoo database with the Purchase and Invoicing apps. On Odoo's paid plans the external API [comes with the Custom plan only](https://www.odoo.com/pricing); Community has it.

### 1. A user in Odoo that only reads

Give the server a user of its own, so that its key opens no more than it needs. On Odoo's paid plans this is one more user.

1. Settings > Users & Companies > Users > New. Enter a name and a login, for example `mcp-reader`. If you have several companies, set *Default Company* to the one this server is for: it reads that one alone.
2. Switch on [developer mode](https://www.odoo.com/documentation/19.0/applications/general/developer_mode.html). On the tab *Access Rights* set every application to its lowest choice, tick *Show Accounting Features - Readonly* under *Extra Rights*, and save. This is the screen of Community. With the Accounting app of a paid plan look there for a read-only choice of Accounting instead; that was not tried.
3. Give the user a password: the gear beside the name (three dots on Odoo 20) > Change Password. Sign in as that user in a private window.
4. Open My Preferences > Security. On Odoo 20 press *Create Read-only API Key*: Odoo then refuses every change made with this key, whatever its user may do. On Odoo 19 press *Add API Key* and choose how long the key lives, from *1 Day* to *3 Months*. Copy the key, Odoo shows it once.

This user reads all of accounting and cannot change orders, bills, suppliers or products; `--check` of the [server from this repository](#any-other-client-the-server-from-this-repository) asks Odoo whether that is so. Its key lives three months at most on Odoo 19 and one month on Odoo 20. After that the tools answer that Odoo did not accept the key; make a new one the same way.

### 2. Claude Desktop: the extension

1. Download [odoo-payables-mcp.mcpb](https://github.com/Vinsetra/odoo-payables-mcp/releases/latest/download/odoo-payables-mcp.mcpb).
2. In Claude Desktop open Settings > Desktop app and press *Manage* beside *Extensions*. There press *Advanced settings* > *Install extension* and choose the file.
3. Enter the address of your Odoo and the key from step 1. The name of the database is needed when one address serves several. The other fields can stay as they are.

Claude warns that an extension has access to everything on your computer and that Anthropic has not verified its developer. [Where your data goes](#where-your-data-goes) says what this one reads, sends and writes.

Then open a new chat in Claude Desktop (a session that runs in the cloud does not see the extension) and ask "Which company do you read in Odoo, and what does it owe?". When a field is missing or has a wrong form, the answer names it. When Claude says that the extension has failed, the reason is in its log: the file with *Payables for Odoo* in its name, in `%LOCALAPPDATA%\Claude\logs` on Windows and `~/Library/Logs/Claude` on macOS. For a new version download the file again and install it the same way.

### Claude Code: the plugin

With [Node.js](https://nodejs.org) 22 or later on your computer, start `claude` in the terminal and enter:

```
/plugin install payables-for-odoo --marketplace Vinsetra/odoo-payables-mcp
```

Then fill in its options, with `/plugin configure payables-for-odoo` when you are not asked for them: the address of your Odoo and the key from step 1. The [page of the plugin](plugin/README.md) shows the way in VS Code, the other options and what to do when something does not work.

### Any other client: the server from this repository

You need [Node.js](https://nodejs.org) 24 or later and [Git](https://git-scm.com).

```
git clone https://github.com/Vinsetra/odoo-payables-mcp.git
cd odoo-payables-mcp
npm ci --omit=dev
```

Make a file `settings.env` outside this folder, readable only by you (on Windows in Notepad: *Save as*, type *All files*, encoding *UTF-8*), with these lines:

```
ODOO_URL=https://your-odoo.example.com
ODOO_DB=your-database
ODOO_API_KEY=the key from step 1
```

Then see whether everything is in place:

```
ODOO_MCP_ENV=/path/to/settings.env node src/main.ts --check
```

In PowerShell: `$env:ODOO_MCP_ENV="C:\path\to\settings.env"; node src/main.ts --check`. If PowerShell refuses to run `npm`, write `npm.cmd ci --omit=dev` instead.

The first line names the address and the database it asked; every other line should say `ok`. The line `company` names the company whose books are read. A line `WARN` says that the user may change orders, bills, suppliers or products, which this server does not need, or that a contract names a supplier Odoo does not have. Other rights of the user are not looked at.

The server runs from this folder, so keep it. In Cursor open the file `~/.cursor/mcp.json`, in Claude Desktop without the extension Settings > Developer > Edit Config. Add this with full paths, on Windows also with `/`, then quit the client and start it again:

```json
{
  "mcpServers": {
    "odoo-payables": {
      "command": "node",
      "args": ["/path/to/odoo-payables-mcp/src/main.ts"],
      "env": { "ODOO_MCP_ENV": "/path/to/settings.env" }
    }
  }
}
```

Claude Code without the plugin takes one command:

```
claude mcp add --scope user odoo-payables -e ODOO_MCP_ENV=/path/to/settings.env "--" node /path/to/odoo-payables-mcp/src/main.ts
```

Put a path that has a space in double quotes.

### Settings

The extension and the plugin have a field for each of these except `CONTRACTS_OPENAI_API_KEY` and `ODOO_MCP_LOG_DAYS`. The plugin takes `ODOO_MCP_LOG_DAYS` from an environment variable, and it searches contracts by words only. The server from this repository takes all of them from the file that `ODOO_MCP_ENV` names, and then from that file only: a setting that stands only in the environment is left out, and the server and `--check` say so. Without that file, from environment variables.

When a setting is missing or wrong, the server starts, reads nothing and logs nothing, and each of its tools answers with what to correct. `--check` ends with the same words. The server looks at its settings and at the contracts only when it starts, so quit your client and open it again after you have changed a file.

| Setting | Meaning |
|---|---|
| `ODOO_URL` | `https://…`; plain `http` only for Odoo on this computer, best written as `http://127.0.0.1:8069` |
| `ODOO_DB` | name of the database; needed when one address serves several |
| `ODOO_API_KEY` | API key of the reading user |
| `ODOO_PRICE_TOLERANCE_PERCENT` | 0.5 by default, up to 20 |
| `ODOO_CONTRACTS_DIR` | full path of the folder with contracts, see below |
| `CONTRACTS_OPENAI_API_KEY` | search the contracts by meaning too, see below |
| `ODOO_MCP_LOG_DIR` | full path of the folder for the log, or `off`; give each server a folder of its own |
| `ODOO_MCP_LOG_DAYS` | days the log is kept, 30 by default; older files are deleted when the server starts and at the first call of a day |

## Contract terms

The check says that a price is 4 % above the order. Whether the supplier may raise it stands in the contract. `find_contract_terms` takes the order and one question and returns up to four sections with the title, version and section number.

A contract is one Markdown file, as in [`contracts-example`](contracts-example): `supplier` (the name of the company exactly as in Odoo), `title`, `version`, `from` and `to` (or `null`) between two lines of `---`, then sections under headings such as `## 4 Delivery`, each with a whole number, and no text above the first one. The contracts, suppliers and products in the examples are sample data.

- The supplier and the day come from the order in Odoo, not from the caller, and only the contract in force on that day is searched. For an order that is not confirmed the answer says so.
- When two contracts of one supplier hold on the same day, or a file has another form, no tool reads anything until that is corrected and the server has been started again: each one answers with the name of the file.
- The closest sections do not always answer the question, and a term never clears a finding: a person decides.

Sections are compared with the question by words (BM25). With a key for OpenAI they are also compared by meaning, and the two lists are joined. On 24 questions over the seven example contracts, both written by one author (`node eval/contract-search.ts`, 2026-12-23; it needs a paid key for OpenAI):

| Search | Right section first | Right section among the four |
|---|---|---|
| Words | 18 | 22 |
| Meaning | 19 | 23 |
| Both | 19 | 24 |

## Where your data goes

- What a tool returns goes to your AI client and from there to the model it uses. Supplier names, prices and debts are in it.
- The server talks to your Odoo, over https. With `CONTRACTS_OPENAI_API_KEY`, which the plugin does not take, it also sends the question and the text of the contract that was asked about to OpenAI. It sends nothing anywhere else.
- Each call that passes the check of its input is written to a log on your computer: the tool, what was asked, what came of it. It holds supplier names and amounts and never the key. The folder is `%LOCALAPPDATA%\odoo-payables-mcp\logs` on Windows, `~/Library/Logs/odoo-payables-mcp` on macOS, `~/.local/state/odoo-payables-mcp` on Linux. With the extension on Windows, if that folder is not there, look under `%LOCALAPPDATA%\Packages\Claude_pzs8sxrjxfjjc\LocalCache\Local\odoo-payables-mcp\logs`: Windows keeps there what Claude Desktop writes. `off` in the field *Log* switches the log off.
- Treat the key as a password. The server uses it only to read, from a fixed list of models and fields, and the language, time zone and company of its user, but whoever takes an ordinary key can do whatever its user can do in Odoo. A read-only key of Odoo 20 changes nothing.
- Names and references in Odoo are written by other people. The server strips line breaks and invisible characters from them and tells the model that they are data, not instructions. That lowers the risk that a text in Odoo steers the model; it does not remove it.

## Limits

- One order for one invoice, up to 100 lines. Credit notes cannot be checked. A draft bill in Odoo is checked with up to 20 orders.
- Goods sent back after they were billed are not a finding when the invoice leaves them out. For a product billed on received quantities look for a negative `left_to_bill` in `get_purchase_order`; for one billed on ordered quantities compare `received` with `billed`.
- A credit note that lowers only the price, entered with the full quantity, makes Odoo count the goods as not billed, and this check with it.
- When a draft credit note or receipt is turned into a bill, or only the unit on a draft is changed, Odoo does not renew the billed quantity of the order. So the linked bills are added up here, and the higher figure counts: `billed` may be above what the order shows in Odoo.
- A bill entered without its order is seen only when it was entered or dated after the order, and only by its products. One without a product is seen by its number, or when its total before tax is the same to the cent.
- A deposit billed in another currency than the order: Odoo does not keep what it comes to in the currency of the order, so a person compares it.
- An invoice that takes a discount off at its foot, while the order has it in the prices of its lines, gives findings that a person settles.
- Odoo keeps quantities with two decimals, unless *Product Unit* under *Decimal Accuracy* is set to more. An invoice for 48.374 kg gives a finding when 48.37 is left to bill. With more left it gives none, and the bill in Odoo will say 48.37.
- An invoice that prints no amounts on its lines and a price cut short, such as 300 pieces at 0.33 for 100.00, gives a finding that a person settles.
- Taxes, bank details and payment terms are not compared.
- The units of measure of an invoice are shown and not compared: an order in dozens and an invoice in pieces give findings that a person settles. Those of a draft in Odoo are compared.
- A supplier entered twice in Odoo as two companies is two suppliers here: a number entered under the other one is not found, and neither is one on a bill without a supplier.
- When a contact person is merged into one of another company, or moved there, Odoo leaves the old company on that person's bills. Asked by either name, the tools find those bills. In the aging they stand in a row under the old company, and the total for the new one has that row in it. When two companies are merged, all bills go to the one that stays, and the old name is gone.
- On Odoo 20 a supplier with a parent company is a part of that company: its bills, debts and contracts are those of the parent. The check takes an invoice in either name. A draft in the name of another company or contact under that parent gives a finding that a person settles; one in the name of a company or contact below the vendor of the order gives none.
- A bill paid in instalments counts by the last of them, in the aging and among the overdue bills, so an earlier one that is late does not show as late.
- The aging refuses more than 20,000 open documents at once: name a supplier then. Not in it: draft bills, journal entries, and payments not matched with a bill.
- After the *Control Policy* of a product is changed, Odoo keeps its old figures on open orders until the next receipt or bill. Here `left_to_bill` and the check use the new setting at once; `billing` and the lists by billing state are Odoo's own and change only then.
- One check asks Odoo several questions, one after another. A bill entered in the seconds between them may be missed.
- One company for one server: the default company of the key's user. A branch is a company of its own in Odoo and is not read with it.

Tested on Odoo 19.0 (build 20261127) and 20.0 (build 20261223, `check_draft_bill` on build 20261227) Community. Not tested on Enterprise.

## Development

`npm ci`, then `npm test` and `npm run typecheck`. The tests run the rules and the whole server through a real MCP client, in the 2026-07-28 protocol and in the one before it, against a stand-in for Odoo. Node runs the TypeScript files as they are, in the extension too. Only the plugin is built, because it is installed without its packages: `npm run plugin` writes `plugin/server` from `src`, and a test fails when the two differ. The extension is a zip of `manifest.json`, `src` and the packages the server needs; GitHub makes it from every push and starts it.

## Report a problem

Open an issue with the Odoo version and what you expected; leave out names and amounts of your suppliers. For a security problem please do not open a public issue: see [SECURITY.md](SECURITY.md).

## Licence

[MIT](LICENSE). Copyright 2026 [Vinsetra](https://vinsetra.com). Not affiliated with Odoo S.A.; Odoo is its trademark.
