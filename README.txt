NET WORTH - offline iPhone app

Put it on your phone (once)
1. Unzip. Create a public GitHub repository, choose "Add file > Upload files", and upload every file in the folder.
2. Repository Settings > Pages > Deploy from a branch > main, / (root) > Save.
3. After a minute or two, open the Pages address in Safari on the iPhone.
4. Share > Add to Home Screen.
5. Open the new icon while online, then tap Import workbook and pick your .xlsx.
6. Turn on Airplane Mode and reopen to confirm it works offline.

Never upload your Excel file to the repository. Only the app code goes there.

Updating data: edit in Excel, then Settings > Import updated workbook.

What the app reads
- "Networth Overall": monthly totals, debt, notes, goal text in the header row
- "Monthly Tracking": holdings (month block starts with date + "Cash Instruments", ends at "Totals")
- "Debt" and "Gold and Silver stacking"
A month appears once its Investments total is above zero and it is not in the future.

If you change app files later, change networth-v1 in sw.js to v2, then reopen the app twice.
fflate.js is the fflate library (MIT licence, see fflate-LICENSE.txt).
