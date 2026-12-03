# What staff can ask the assistant

Every kind of question the AI assistant answers, by module, in English, Hindi and Hinglish (Hindi in Latin
letters), with the tool that answers it. This file is generated from
`apps/ai/tests/question_bank.json` by `apps/ai/scripts/question_doc.py`; the routing test
(`apps/ai/tests/test_question_bank.py`) checks that all 196 questions reach their tool through the rules
alone, without the model, so they are answered in about a second.

Add a question to the bank whenever one is answered wrongly, fix the routing until the test passes, and
run `pnpm --filter @dms/api assistant:hints` (the shared rules' reading of each question) and this script.

## How a question is routed

1. **Thanks, greetings, "ok"**: a short reply.
2. **A change** (confirm, cancel, keep ordering open, mark unavailable, record a payment), **an order number**
   or **a message to write**: the shared rules (`packages/domain`), which recognise these precisely. A question
   that only *asks* about such things ("kitne orders confirm hue?", "is the window open?") is not a change.
3. **How to do something, who may, what a feature means** ("how do I…", "who can…", "what is the cutoff?"):
   the guide, written from the documented workflows.
4. **Otherwise, what the question is about** (`apps/ai/dms_ai/router.py`): every subject named is found, and
   the first in this order wins, so the specific thing asked about beats the context it is asked in
   ("how many **products** … while ordering" is about products, not orders):

   1. `dashboard_today`
   2. `run_report`
   3. `order_windows`
   4. `not_ordered`
   5. `non_delivery_days`
   6. `pending_registrations`
   7. `staff_users`
   8. `recent_changes`
   9. `announcements`
   10. `masters_info`
   11. `categories`
   12. `delivery_cycles`
   13. `demand_sheet`
   14. `distributor_account`
   15. `crates`
   16. `dues`
   17. `top_products`
   18. `sales_report`
   19. `stock_register`
   20. `grn_list`
   21. `product_price`
   22. `distributor_details`
   23. `retailers`
   24. `routes`
   25. `products_list`
   26. `orders_summary`
   27. `distributors_list`
   28. `help`

5. **Nothing recognised**: the model reads the question (slower), then the conversation so far.

Every tool reads the API as the person asking, so their own permissions and routes apply; the permission
each tool needs is listed below. Changes are only proposed: nothing happens until the person presses Confirm.

## Tools

| Tool | Answers | Needs |
| --- | --- | --- |
| `orders_summary` | how many orders / list or value of orders for a day, optionally one distributor's | `orders.view` |
| `order_status` | the status or details of one order, named by its number (like AM261202-000001) | `orders.view` |
| `demand_sheet` | the demand / loading / dispatch sheet: how much of each product to send | `orders.view` |
| `not_ordered` | which distributors have not ordered yet | `orders.view` |
| `distributors_list` | the list or count of distributors | `distributors.view` |
| `product_price` | the price or rate of a product | `prices.view` |
| `sales_report` | sales or revenue over a period (week, month, last N days) | `reports.view` |
| `top_products` | best-selling products | `reports.view` |
| `stock_register` | stock in hand | `stock.view` |
| `grn_list` | goods received (GRN, trucks) | `grn.view` |
| `dues` | outstanding, dues, who owes money, credit and balances of all distributors | `accounts.view` |
| `distributor_account` | one distributor's account or statement | `accounts.view` |
| `confirm_orders` | confirm submitted orders (a change) | `orders.confirm` |
| `cancel_order` | cancel one order (a change) | `orders.fulfil` |
| `keep_window_open` | keep ordering open / extend the window for a distributor (a change) | `orders.override` |
| `product_availability` | mark a product available or unavailable / out of stock (a change) | `products.manage` |
| `record_payment` | record a payment received (a change) | `accounts.payments.record` |
| `draft_message` | write or draft a message, reminder or notice for distributors | `assistant.use` |
| `crates` | crates held by distributors or a distributor's shops | `crates.view` |
| `retailers` | retailers / shops: how many, list, a distributor's shops | `retailers.view` |
| `delivery_cycles` | delivery cycles / delivery schedule: morning or evening, delivery time, days, ordering cutoff | `masters.view` |
| `non_delivery_days` | non-delivery days, holidays, days with no delivery (chhutti) | `masters.view` |
| `routes` | routes and depots, and how many distributors on each | `masters.view` |
| `products_list` | the product list / catalogue: which products, how many, which are unavailable | `products.view` |
| `categories` | product categories (milk, curd, paneer…) and how many products in each | `products.view` |
| `masters_info` | other set-up lists: crate types and deposits, document types distributors upload, units | `masters.view` |
| `order_windows` | the ordering window now: when it opens and closes, who it was kept open for | `orders.view` |
| `pending_registrations` | new distributor applications / registrations waiting for approval | `distributors.view` |
| `staff_users` | staff users, their roles and permissions | `users.view` |
| `recent_changes` | recent changes / activity / audit log: who did what | `audit.view` |
| `announcements` | announcements or notices sent to distributors | `announcements.send` |
| `dashboard_today` | today at a glance: orders, value, who has not ordered, crate checks, applications (dashboard / overview) | `dashboard.admin.view` |
| `distributor_details` | one distributor's details: code, owner, mobile, address, route, status, shops | `distributors.view` |
| `run_report` | a report over a period: route-wise, distributor-wise, product-wise, delivery and short supply, cancelled, crate movements, regularity, monthly trend | `reports.view` |
| `app_guide` | how the system works: how to do something, what a status or rule means, who can do what | `assistant.use` |
| `help` | what the assistant can do | anyone |
| `small_talk` | thanks, praise or a greeting: a short friendly reply | anyone |

## Questions by module

### Orders: how many, which, value

| Question | Answered by |
| --- | --- |
| How many orders for tomorrow? | `orders_summary` |
| how many orders today | `orders_summary` |
| show today's orders | `orders_summary` |
| list of orders for 5 December | `orders_summary` |
| what is the total order value today | `orders_summary` |
| aaj ke orders kitne hain | `orders_summary` |
| kal ke order dikhao | `orders_summary` |
| kal ke orders ki list do | `orders_summary` |
| आज कितने ऑर्डर आए | `orders_summary` |
| कल के ऑर्डर दिखाओ | `orders_summary` |
| Govind ke aaj ke order dikhao | `orders_summary` |
| orders of Shiv Shakti Dairy for tomorrow | `orders_summary` |
| how many orders were delivered yesterday | `orders_summary` (delivered) |
| kitne orders confirm hue aaj | `orders_summary` (confirmed) |
| which orders are still pending | `orders_summary` (submitted) |
| dispatched orders today | `orders_summary` (dispatched) |
| aaj kitne order cancel hue | `orders_summary` (cancelled) |
| rejected orders for tomorrow | `orders_summary` (rejected) |
| kitne order deliver ho gaye | `orders_summary` (delivered) |
| रद्द हुए ऑर्डर कितने हैं | `orders_summary` (cancelled) |

### One order

| Question | Answered by |
| --- | --- |
| What is the status of AM261202-000004? | `order_status` |
| AM261202-000001 kahan tak pahuncha | `order_status` |
| show order AM261201-000003 | `order_status` |
| AM261202-000002 का स्टेटस क्या है | `order_status` |

### Demand and dispatch sheet

| Question | Answered by |
| --- | --- |
| demand sheet for tomorrow | `demand_sheet` |
| loading sheet for tomorrow | `demand_sheet` |
| 30 november ka dispatch sheet dijiye | `demand_sheet` |
| kal kitna maal bhejna hai | `demand_sheet` |
| kal ki demand batao | `demand_sheet` |
| कल की डिमांड शीट दिखाओ | `demand_sheet` |
| how much of each product is ordered for tomorrow | `demand_sheet` |
| kal kitna paneer bhejna hai | `demand_sheet` |

### Who has (not) ordered

| Question | Answered by |
| --- | --- |
| Who has not ordered yet? | `not_ordered` |
| kisne abhi tak order nahi kiya | `not_ordered` |
| किसने ऑर्डर नहीं किया | `not_ordered` |
| jin distributor ne order nahi lagaya hai unki list do | `not_ordered` |
| which distributors are yet to order for tomorrow | `not_ordered` |
| kitne distributors ne aaj order kiya | `order_windows` |
| how many distributors have ordered for tomorrow | `order_windows` |

### Ordering window and cutoff

| Question | Answered by |
| --- | --- |
| is the ordering window open | `order_windows` |
| kya ordering window abhi khula hai | `order_windows` |
| when does ordering close today | `order_windows` |
| order kab tak le sakte hain aaj | `order_windows` |
| for whom was ordering kept open | `order_windows` |
| ऑर्डर विंडो कब बंद होगी | `order_windows` |
| what is the order window | `app_guide` |
| what is the cutoff | `app_guide` |

### Distributors

| Question | Answered by |
| --- | --- |
| how many distributors are there | `distributors_list` |
| list all distributors | `distributors_list` |
| kitne vitarak hain | `distributors_list` |
| वितरकों की सूची दिखाओ | `distributors_list` |
| active distributors | `distributors_list` (active) |
| which distributors are suspended | `distributors_list` (suspended) |
| distributors on route Ayodhya - 01 | `distributors_list` |
| Govind ka mobile number kya hai | `distributor_details` |
| Shiv Shakti Dairy kis route par hai | `distributor_details` |
| details of Saryu Distributors | `distributor_details` |
| Govind Kumar Traders ki jankari do | `distributor_details` |
| गोविंद का मोबाइल नंबर | `distributor_details` |

### New applications

| Question | Answered by |
| --- | --- |
| any new distributor applications? | `pending_registrations` |
| koi naya distributor apply kiya hai? | `pending_registrations` |
| pending registrations | `pending_registrations` |
| how many applications are waiting for approval | `pending_registrations` |
| नए आवेदन कितने हैं | `pending_registrations` |
| explain registrations | `app_guide` |

### Products and catalogue

| Question | Answered by |
| --- | --- |
| humare paas kul kitne utpaad hain | `products_list` |
| how products are there. to choose while giving an order | `products_list` |
| how many products are there | `products_list` |
| list all products | `products_list` |
| कुल कितने उत्पाद हैं | `products_list` |
| kaun kaun se products hain | `products_list` |
| paneer products kaun se hain | `products_list` |
| which products are unavailable | `products_list` |
| kaun sa product abhi available nahi hai | `products_list` |
| show the catalogue | `products_list` |
| how many items can a distributor order | `products_list` |
| dahi ke kitne product hain | `products_list` |
| categories kitni hain | `categories` |
| what are the product categories | `categories` |
| श्रेणियाँ दिखाओ | `categories` |

### Prices

| Question | Answered by |
| --- | --- |
| what's the rate of paneer? | `product_price` |
| toned milk ka daam kya hai | `product_price` |
| paneer ka rate kya hai | `product_price` |
| दूध की कीमत क्या है | `product_price` |
| MRP of full cream milk 500 ml | `product_price` |
| price of curd 200 g | `product_price` |

### Sales, best sellers and reports

| Question | Answered by |
| --- | --- |
| sales this week | `sales_report` |
| is mahine ki bikri kitni hui | `sales_report` |
| revenue for the last 30 days | `sales_report` |
| पिछले महीने की बिक्री | `sales_report` |
| best selling products this month | `top_products` |
| sabse zyada kya bikta hai | `top_products` |
| top 5 products | `top_products` |
| route wise sales this month | `run_report` |
| distributor wise report for november | `run_report` |
| distributor performance report | `run_report` |
| which distributors order regularly | `run_report` |
| cancelled orders this month | `run_report` |
| delivery report for last week | `run_report` |
| short supply this month | `run_report` |
| crate movement report | `run_report` |
| morning cycle summary | `run_report` |
| monthly order trend | `run_report` |

### Today at a glance

| Question | Answered by |
| --- | --- |
| today's summary | `dashboard_today` |
| aaj ka haal batao | `dashboard_today` |
| dashboard dikhao | `dashboard_today` |
| give me an overview | `dashboard_today` |
| aaj ka business kaisa raha | `dashboard_today` |
| आज का सारांश | `dashboard_today` |

### Stock and goods received

| Question | Answered by |
| --- | --- |
| what is my stock summary | `stock_register` |
| stock summary | `stock_register` |
| paneer ka stock kitna hai | `stock_register` |
| godown mein kitna maal hai | `stock_register` |
| स्टॉक कितना है | `stock_register` |
| closing stock today | `stock_register` |
| goods received today | `grn_list` |
| aaj kitne truck aaye | `grn_list` |
| GRN list | `grn_list` |
| माल प्राप्ति दिखाओ | `grn_list` |

### Money: outstanding, credit, accounts

| Question | Answered by |
| --- | --- |
| what is outstanding and credit details | `dues` |
| outstanding and credit details | `dues` |
| who owes money | `dues` |
| kiska bakaya hai | `dues` |
| बकाया कितना है | `dues` |
| total outstanding | `dues` |
| how much credit do distributors have | `dues` |
| aaj kitna payment aaya | `dues` |
| Govind ka bakaya kitna hai | `dues` |
| Govind ka khata dikhao | `distributor_account` |
| statement of Shiv Shakti Dairy | `distributor_account` |
| Saryu Distributors ka hisab | `distributor_account` |
| गोविंद का खाता | `distributor_account` |

### Crates

| Question | Answered by |
| --- | --- |
| how many crates do distributors hold | `crates` |
| how many carates distributors hold | `crates` |
| Govind ki dukano ke paas kitne crate hain | `crates` |
| kitne crate bahar hain | `crates` |
| क्रेट कितने बाकी हैं | `crates` |
| crate deposit kitna hai | `masters_info` |
| what are the crate types | `masters_info` |

### Retailers (shops)

| Question | Answered by |
| --- | --- |
| how many retailers are there | `retailers` |
| Govind ki dukanein dikhao | `retailers` |
| kitni dukaan hain | `retailers` |
| shops without location | `retailers` |
| रिटेलर कितने हैं | `retailers` |
| how many shops does Shiv Shakti have | `retailers` |

### Set-up: cycles, holidays, routes, masters

| Question | Answered by |
| --- | --- |
| what are the non delivery days? | `non_delivery_days` |
| kal chhutti hai kya | `non_delivery_days` |
| छुट्टी के दिन कौन से हैं | `non_delivery_days` |
| any holidays coming up | `non_delivery_days` |
| what are the delivery cycles | `delivery_cycles` |
| delivery kis time hoti hai | `delivery_cycles` |
| morning delivery ka time kya hai | `delivery_cycles` |
| what are the routes | `routes` |
| list the routes | `routes` |
| kitne route hain | `routes` |
| which documents does a distributor need | `masters_info` |
| what units are products measured in | `masters_info` |
| show the masters | `masters_info` |

### Staff, history and announcements

| Question | Answered by |
| --- | --- |
| show staff users and roles | `staff_users` |
| staff users kaun kaun hain | `staff_users` |
| how many users are there | `staff_users` |
| show recent activity | `recent_changes` |
| what changed recently | `recent_changes` |
| kisne kya badla aaj | `recent_changes` |
| which announcements were sent | `announcements` |

### How the system works

| Question | Answered by |
| --- | --- |
| how do I place an order | `app_guide` |
| how do I change an order after placing it? | `app_guide` |
| order kaise badle | `app_guide` |
| how does payment work | `app_guide` |
| who can approve distributors | `app_guide` |
| who can change routes | `app_guide` |
| how do I add a holiday | `app_guide` |
| how to return crates | `app_guide` |
| what happens if supply is short | `app_guide` |
| ऑर्डर कैसे दें | `app_guide` |

### Changes (always asked to confirm)

| Question | Answered by |
| --- | --- |
| Confirm all submitted orders for tomorrow | `confirm_orders` |
| kal ke saare orders confirm karo | `confirm_orders` |
| cancel order AM261202-000003 because the distributor asked | `cancel_order` |
| keep ordering open for Shiv Shakti till 7 pm because the van broke down | `keep_window_open` |
| Govind ke liye window khula rakho | `keep_window_open` |
| toned milk 500 ml is out of stock today | `product_availability` |
| mark paneer 200 g unavailable | `product_availability` |
| Record a payment of ₹500 from Govind | `record_payment` |
| Govind se 5000 ka payment mila UPI se, darj karo | `record_payment` |

### Messages

| Question | Answered by |
| --- | --- |
| write a notice that tomorrow's delivery will be one hour late | `draft_message` |
| jin distributor ne order nahi lagaya hai unke liye soochna likhen | `draft_message` |
| write an order reminder to Shiv Shakti | `draft_message` |
| suchna likho ki kal delivery late hogi | `draft_message` |
| जिन्होंने ऑर्डर नहीं किया उनके लिए सूचना लिखें | `draft_message` |
| payment reminder likho Govind ke liye | `draft_message` |

### Greetings and help

| Question | Answered by |
| --- | --- |
| what can you do | `help` |
| hello | `small_talk` |
| madad | `help` |
| thank you | `small_talk` |
| bahut achhe | `small_talk` |
| धन्यवाद | `small_talk` |
