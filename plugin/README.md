# Payables for Odoo

A plugin for Claude Code. Claude looks up purchase orders and vendor bills in your Odoo 19 or 20, shows what you owe, and checks a supplier invoice, or a draft bill that is already in Odoo, against its order and receipts.

It only reads: no tool creates or changes anything in Odoo. The check is ordinary code and not a model, so the same invoice compared with the same records always gets the same answer.

## Examples

The suppliers and orders here are sample data. Use names and numbers from your own Odoo.

**1. "Check this invoice against order P00058."** Add the PDF of the invoice to the message. Claude reads it, shows you the values it read, and names each difference from the order and the receipts, for example:

> PRP-1555: billed at 6.45, ordered at 6.2 before tax: 4.0 % higher, more than the allowed 0.5 %.
>
> HRW-28: billed 200, left to bill 50 (billed on received quantities: ordered 200, received 200, billed before 150).

**2. "What do we owe Harrowgate Rotor Works, and how much of it is late?"** Claude answers with the open bills less the open credit notes, split by days past due.

**3. "Which orders are received and wait for a bill?"** Claude lists them with their dates, suppliers and amounts.

**4. "Check the drafts from Harrowgate Rotor Works that wait in Odoo."** Claude compares each draft bill with the orders it is linked to.

A result without differences approves nothing: compare the values Claude shows with the paper, and decide yourself.

## Set up

You need

- Claude Code on your own computer: in the terminal, in VS Code, or in the *Code* tab of the desktop app with a session that runs on this computer. Chats do not start a plugin's server, and Cowork skips this one because it does not ask for the address and the key;
- [Node.js](https://nodejs.org) 22 or later;
- Odoo 19 or 20 with the Purchase and Invoicing apps: Community, or a paid plan with the external API. Its address starts with `https://`; plain `http://` works only for an Odoo on this same computer;
- the API key of an Odoo user that may only read accounting. [How to make this user and its key](https://github.com/Vinsetra/odoo-payables-mcp#1-a-user-in-odoo-that-only-reads).

Install the plugin in the terminal or in VS Code.

**In the terminal**, with Claude Code 2.1.275 or later (`claude --version` shows it), start `claude` and enter:

```
/plugin install payables-for-odoo --marketplace Vinsetra/odoo-payables-mcp
```

**In VS Code** enter `/plugins` in the prompt box of Claude Code, add `Vinsetra/odoo-payables-mcp` on the tab *Marketplaces*, and press *Install* on the tab *Plugins*.

**For the *Code* tab of the desktop app** install it in one of these two ways, for yourself and not for one project: programs on one computer share it.

Then fill in its options. When you are not asked for them, enter `/plugin configure payables-for-odoo` in the terminal, or in VS Code enter `/plugins` and press the gear on the row of the plugin. The same way you change them later.

| Option | What to enter |
|---|---|
| Odoo address | the address without what follows the name, for example `https://your-odoo.example.com` |
| API key | the key of the reading user |
| Database | its name; needed only when one address serves several |
| Price tolerance, percent | how far a billed price may be from the order; 0.5 unless you change it |
| Folder with supplier contracts | [contracts as Markdown files](https://github.com/Vinsetra/odoo-payables-mcp#contract-terms), to look up what was agreed. Leave it empty when you have none: with a folder without `.md` files no tool works |
| Log | empty for the usual folder, `off` for no log, or the full path of another folder |

Then ask: "Which company do you read in Odoo, and what does it owe?"

## Tools

| Tool | What it returns |
|---|---|
| `check_vendor_invoice` | the differences between an invoice and its order |
| `check_draft_bill` | the differences between a draft bill in Odoo and the orders it is linked to |
| `list_purchase_orders` | orders by supplier and billing state |
| `get_purchase_order` | one order: ordered, received, billed and left to bill |
| `list_vendor_bills` | bills and credit notes with the orders they are linked to |
| `payables_aging` | what is owed, split by days past due |
| `find_contract_terms` | sections of the supplier's contract closest to a question; only with a folder of contracts |

[Every finding of the check](https://github.com/Vinsetra/odoo-payables-mcp#the-check) and [what it does not see](https://github.com/Vinsetra/odoo-payables-mcp#limits) are described in the repository.

## Privacy

Vinsetra receives nothing: there is no account, no server of ours and no usage statistics in this plugin. It runs on your computer.

- **What it reads.** Purchase orders, vendor bills, receipts, suppliers and products of one company in your Odoo, with the key you give it. This holds names of suppliers and of their contact persons, prices and debts. It also reads the language, the time zone and the company of the key's user, and the contracts in the folder you name.
- **Where it goes.** The answer of a tool goes to Claude, as everything in your conversation does. The server itself talks to your Odoo and to nobody else.
- **What it keeps.** A log on your computer: the tool, what was asked, what came of it, with supplier names and amounts and never the key. While the log is on, files older than 30 days are deleted. The folder is `%LOCALAPPDATA%\odoo-payables-mcp\logs` on Windows, `~/Library/Logs/odoo-payables-mcp` on macOS, `~/.local/state/odoo-payables-mcp` on Linux. With the desktop app on Windows, if that folder is not there, look under `%LOCALAPPDATA%\Packages\Claude_pzs8sxrjxfjjc\LocalCache\Local\odoo-payables-mcp\logs`. `off` in the option *Log* switches it off. You may delete the files at any time; after you switch the log off or remove the plugin nothing else deletes them.
- **Your key.** Claude Code keeps it in the Keychain on macOS, and elsewhere in the file `.credentials.json` in the folder `.claude` of your user. Use the key of a user that may only read, because whoever takes a key can do what its user can.

Questions about this: hello@vinsetra.com.

## When something does not work

**An answer says what is wrong:**

| Message | What to do |
|---|---|
| `ODOO_URL must be a whole address`, `must be the bare address` or `must be https` | enter `https://` and the name, without `/web` or anything else after it |
| `ODOO_DB holds an API key` | the key was put into the option *Database* |
| `ODOO_CONTRACTS_DIR holds no contract` | choose the folder that has the `.md` files, or empty the option |
| the name of a contract and what is wrong in it | correct that file after [these examples](https://github.com/Vinsetra/odoo-payables-mcp/tree/main/contracts-example), or take it out of the folder |
| `Odoo cannot be reached` | open the address of your Odoo in a browser on this computer. When it does not open there either, correct it in the options |
| `Odoo did not accept the API key` | a key ends after three months at most on Odoo 19 and after one month on Odoo 20: make a new one and enter it in the options |
| `Odoo does not know this address, model or database` | enter the name of your database: one address may serve several |
| `the user of this key has no right to do that` | give the user *Show Accounting Features - Readonly*, as in the steps for the user |
| `No supplier in Odoo has … in its name` | ask by a shorter part of the name, as Odoo has it |

The server starts again when you save the options. If it does not, enter `/mcp` in the terminal, choose `odoo-payables` and press *Reconnect*. Do the same after you have corrected a contract.

**Claude has no tools for Odoo.** Fill in the address and the key: Claude Code does not start the server without them. Then run `node --version`. Install Node.js 22 or later when it is older or missing, close Claude Code and start it again. When that does not help, enter `/mcp` in the terminal, choose `odoo-payables` and open the file that stands after *Log*: the line with `Server stderr` says why.

Not solved? [Open an issue](https://github.com/Vinsetra/odoo-payables-mcp/issues) with the version of Odoo and what you expected, without names and amounts of your suppliers, or write to hello@vinsetra.com. For a security problem see [SECURITY.md](https://github.com/Vinsetra/odoo-payables-mcp/blob/main/SECURITY.md).

## Licence

[MIT](LICENSE). The packages in `server/vendor` have [their own licences](server/vendor/LICENSES.txt). The code in `server` is made from [`src`](https://github.com/Vinsetra/odoo-payables-mcp/tree/main/src) of the repository. Not affiliated with Odoo S.A.; Odoo is its trademark.
