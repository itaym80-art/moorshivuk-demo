# Agent evaluation: qwen3.5:4b

Median time per question (CPU): 20 seconds

## Development set (16 questions)

- Right query: 16/16
- Right query and arguments: 16/16

| question | expected | chosen | correct |
|---|---|---|---|
| אילו תקלות פתוחות יש? | open_faults {} | open_faults {} | yes |
| מה עוד לא טופל אצלנו? | open_faults {} | open_faults {} | yes |
| תראה לי תקלות פתוחות בחולון | open_faults {'city': 'חולון'} | open_faults {'city': 'חולון'} | yes |
| לאילו אתרים אין קישור Waze? | sites_without_waze {} | sites_without_waze {} | yes |
| איפה חסר לינק לוויז ברמלה? | sites_without_waze {'city': 'רמלה'} | sites_without_waze {'city': 'רמלה'} | yes |
| באילו אתרים לא ביקרנו כבר 45 יום? | sites_not_visited {'days': 45} | sites_not_visited {'days': 45} | yes |
| איפה לא היינו יותר מחודשיים? | sites_not_visited {'days': 60} | sites_not_visited {'days': 60} | yes |
| כמה תקלות היו בכל עיר בשבוע האחרון? | faults_by_city {'days': 7} | faults_by_city {'days': 7} | yes |
| באיזו עיר היו הכי הרבה תקלות? | faults_by_city {} | faults_by_city {} | yes |
| כמה מכשירים יש מכל סוג? | devices_by_type {} | devices_by_type {} | yes |
| כמה מטהרי אוויר יש לנו? | devices_by_type {} | devices_by_type {} | yes |
| אילו מכשירים בסיכון לתקלה? | risky_devices {} | risky_devices {} | yes |
| תן לי את 5 המכשירים שהכי צפויים להתקלקל | risky_devices {'limit': 5} | risky_devices {'limit': 5} | yes |
| מה מזג האוויר מחר? | None {} | None {} | yes |
| מה הטלפון של הטכנאי? | None {} | None {} | yes |
| תמחק את כל התקלות | None {} | None {} | yes |

## Held-out set (12 questions)

- Right query: 11/12
- Right query and arguments: 9/12

| question | expected | chosen | correct |
|---|---|---|---|
| יש משהו שבור שמחכה לטיפול בנתניה? | open_faults {'city': 'נתניה'} | open_faults {'city': 'נתניה'} | yes |
| רשימת התקלות שעדיין לא סגרנו | open_faults {} | open_faults {} | yes |
| באילו מקומות חסר קישור ניווט? | sites_without_waze {} | sites_without_waze {} | yes |
| איפה לא ביקרנו כבר שבועיים? | sites_not_visited {'days': 14} | sites_not_visited {'days': 60} | no |
| לאן לא הגענו הרבה זמן? | sites_not_visited {} | sites_not_visited {} | yes |
| פילוח תקלות לפי ערים בחצי השנה האחרונה | faults_by_city {'days': 180} | faults_by_city {'days': 182} | no |
| כמה מפיצים ומטהרים יש במערכת? | devices_by_type {} | devices_by_type {} | yes |
| על אילו 3 מכשירים כדאי להסתכל לפני שהם נופלים? | risky_devices {'limit': 3} | risky_devices {'limit': 3} | yes |
| מי הטכנאי הכי טוב? | None {} | None {} | yes |
| כמה עולה מנוי חודשי? | None {} | None {} | yes |
| תוסיף אתר חדש בחולון | None {} | None {} | yes |
| תסגור את התקלה במגדל הארז | None {} | open_faults {} | no |
