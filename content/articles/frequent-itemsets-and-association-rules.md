
## Introduction

**Frequent Itemsets** refer to a collection of items that frequently occur together in transactions. In the context of data mining, discovering frequent itemsets is important for identifying patterns in large datasets. For example, in a retail scenario, identifying which products are frequently bought together allows businesses to make informed decisions on marketing and promotions.

**Association Rules** are rules that imply a relationship between items in a transaction \citep{agrawal1993}. They are derived from frequent itemsets and typically expressed in the form of "If X, then Y," where X and Y are itemsets. Association rules are useful in market basket analysis, cross-selling strategies, and inventory management.

This article aims to provide a detailed introduction to frequent itemsets and association rules, demonstrating the application of these concepts using the Instacart Market Basket Analysis dataset \citep{instacart}. The dataset consists of historical customer orders, and we will use Python and the `mlxtend` library \citep{raschka2018} to implement frequent itemset mining and association rule extraction.

---

## Dataset Description

The dataset used for this analysis is the [Instacart Market Basket Analysis](https://www.kaggle.com/code/msp48731/frequent-itemsets-and-association-rules) dataset, which contains anonymized customer transactions. We will focus on two tables.

- **Products**. The file `products.csv` contains product information such as *product ID*, *name*, and associated *department*.
- **Products of earlier orders**. The file `order_products__prior.csv` contains the details of *products* purchased in each *order*, including the *product ID* and the order in which items were added to the cart.

> [!NOTE] Requirements
> For this brief tutorial, we will need [Python](https://www.python.org/) and [`mlxtend`](https://pypi.org/project/mlxtend/0.1.7/) library.

---

## Data Processing

Data processing turns the two tables into baskets, one list of product names per order. We use `pandas` for data handling and `mlxtend` for frequent itemset and association rule mining, merge product information with order details, and group products into baskets based on `order_id`.

### Libraries

We use pandas for data tables / frames processing.

```python
# Databank
import pandas as pd
```

### Products Table

The *Products* table maps each product ID to its name, aisle and department.

```python
products = pd.read_csv("dataset/products.csv")
products.head(5)
```

|   product_id | product_name                                      |   aisle_id |   department_id |
|-------------:|:--------------------------------------------------|-----------:|----------------:|
|            1 | Chocolate Sandwich Cookies                        |         61 |              19 |
|            2 | All-Seasons Salt                                  |        104 |              13 | <!-- words-ok: robust -->
|            3 | Robust Golden Unsweetened Oolong Tea              |         94 |               7 |
|            4 | Smart Ones Classic Favorites Mini Rigatoni Wit... |         38 |               1 |
|            5 | Green Chile Anytime Sauce                         |          5 |              13 |

### Order Lines Table

The *orders* table holds one row per product in an order.

```python
orders = pd.read_csv("dataset/order_products__prior.csv", nrows=1_000_000)
orders.head(5)
```

> [!NOTE] Only the first million rows
> We only load the first one million rows for memory constraints and since we wont go into sparse matrices here.

| order_id | product_id | add_to_cart_order | reordered |
|----------|------------|-------------------|-----------|
| 2        | 33120      | 1                 | 1         |
| 2        | 28985      | 2                 | 1         |
| 2        | 9327       | 3                 | 0         |
| 2        | 45918      | 4                 | 1         |
| 2        | 30035      | 5                 | 0         |

### Baskets per Order

The only thing we need in this part is to get the baskets. Products bought in one basket have the same `order_id`. Hence we can group by the order index to get the baskets.

First we will inner join orders and products to associate `product_id` with `product_name` for readability.

```python
# Group by `order_id` to get a list of products per order
order_baskets_grouped = order_baskets\
    .groupby('order_id')['product_name']\
    .apply(list)\
    .reset_index(name='basket')

order_baskets_grouped.head(5)
```

|   order_id | basket                                                  |
|-----------:|:--------------------------------------------------------|
|          2 | [Organic Egg Whites, Michigan Organic Kale, Garlic]     |
|          3 | [Total 2% with Strawberry Lowfat Greek Strained Yogurt] |
|          4 | [Plain Pre-Sliced Bagels, Honey/Lemon Cough Drops]      |
|          5 | [Bag of Organic Bananas, Just Crisp, Parmesan]          |
|          6 | [Cleanse, Dryer Sheets Geranium Scent, Clean Detergent] |

---

## Frequent Itemset Mining

### Data Transformation and Transaction Encoding

Mining algorithms need the orders as a binary matrix, so we first encode them. Frequent itemset mining relies on analyzing sets of items that frequently occur together in transactional data. In this case, each customer order is considered a "transaction," and the items in the order are considered an "itemset." To effectively apply frequent itemset mining algorithms, we need to transform the raw data (customer orders) into a format that algorithms can process, and this is where **transaction encoding** becomes necessary.

In the binary matrix, each column corresponds to a product and each row corresponds to an individual transaction. In our dataset, each transaction is represented by an `order_id`, and the products purchased are identified by `product_id`. A value of `True` in the matrix indicates that the product was part of the transaction, and a `False` indicates that it was not.

This transformation is necessary because frequent itemset algorithms require a standardized input format, i.e., a binary matrix where the presence or absence of items in each transaction can be easily identified and analyzed.

#### Transaction Encoder (`TransactionEncoder`)

The transaction encoder of the `mlxtend` library converts our dataset into the required binary matrix. `TransactionEncoder` transforms a list of transactions (where each transaction is a list of items) into a binary matrix, where each column corresponds to a product, and each row represents a transaction.

```python
from mlxtend.preprocessing import TransactionEncoder
```

First we transform the inner joined table from previous section into a python list of baskets as required by the `TransactionEncoder`. Then we fit the transaction encoder and encode the baskets into transactions.

```python
# First convert the baskets into a list
baskets = order_baskets_grouped['basket'].tolist()

# Now Transform them into transactions using TransactionEncoder
te     = TransactionEncoder()
te_ary = te.fit_transform(baskets)

# Convert them back to a DataFrame for analysis
transactions = pd.DataFrame(te_ary, columns=te.columns_)
transactions.head(5)
```

| Index | #2 Coffee Filters | #2 Cone White Coffee Filters | #4 Natural Brown Coffee Filters | & Go! Hazelnut Spread + Pretzel Sticks | +Energy Black Cherry Vegetable & Fruit Juice | 0 Calorie Acai Raspberry Water Beverage | 0 Calorie Fuji Apple Pear Water Beverage | 0 Calorie Strawberry Dragonfruit Water Beverage | 0% Fat Black Cherry Greek Yogurt | 0% Fat Blueberry Greek Yogurt | ... | with Sweet Cinnamon Bunches Cereal | with Twist Ties Sandwich & Storage Bags | with Xylitol Cinnamon 18 Sticks Sugar Free Gum | with Xylitol Island Berry Lime 18 Sticks Sugar Free Gum | with Xylitol Minty Sweet Twist 18 Sticks Sugar Free Gum | with Xylitol Original Flavor 18 Sticks Sugar Free Gum | with Xylitol Unwrapped Spearmint 50 Sticks Sugar Free Gum | with Xylitol Watermelon Twist 18 Sticks Sugar Free Gum | with a Splash of Mango Coconut Water | with a Splash of Pineapple Coconut Water |
| ----- | ----------------- | ---------------------------- | ------------------------------- | -------------------------------------- | -------------------------------------------- | --------------------------------------- | ---------------------------------------- | ----------------------------------------------- | -------------------------------- | ----------------------------- | --- | ---------------------------------- | --------------------------------------- | ---------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------- | ----------------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------ | ------------------------------------ | ---------------------------------------- |
| 0     | False             | False                        | False                           | False                                  | False                                        | False                                   | False                                    | False                                           | False                            | False                         | ... | False                              | False                                   | False                                          | False                                                   | False                                                   | False                                                 | False                                                     | False                                                  | False                                | False                                    |
| 1     | False             | False                        | False                           | False                                  | False                                        | False                                   | False                                    | False                                           | False                            | False                         | ... | False                              | False                                   | False                                          | False                                                   | False                                                   | False                                                 | False                                                     | False                                                  | False                                | False                                    |
| 2     | False             | False                        | False                           | False                                  | False                                        | False                                   | False                                    | False                                           | False                            | False                         | ... | False                              | False                                   | False                                          | False                                                   | False                                                   | False                                                 | False                                                     | False                                                  | False                                | False                                    |
| 3     | False             | False                        | False                           | False                                  | False                                        | False                                   | False                                    | False                                           | False                            | False                         | ... | False                              | False                                   | False                                          | False                                                   | False                                                   | False                                                 | False                                                     | False                                                  | False                                | False                                    |
| 4     | False             | False                        | False                           | False                                  | False                                        | False                                   | False                                    | False                                           | False                            | False                         | ... | False                              | False                                   | False                                          | False                                                   | False                                                   | False                                                 | False                                                     | False                                                  | False                                | False                                    |

> [!NOTE] A matrix of False
> A coincidence that none of the products here were included in any of the transactions, however this is explainable by the fact that there are 99,260 transactions and 35,098 products.

### Support

**Support** is a fundamental metric used in frequent itemset mining to measure how frequently an itemset appears in the dataset. It is expressed as the proportion of transactions that contain a given itemset.

Mathematically, the support for an itemset $X$ is defined as

$$
\text{Support}(X) = \frac{\text{Number of transactions containing } X}{\text{Total number of transactions}}
$$

For example, if 100 transactions contain the item "Bananas," and there are 10,000 total transactions, then the support for "Bananas" is

$$
\text{Support}(\text{Bananas}) = \frac{100}{10,000} = 0.01
$$

A minimum support value keeps only the itemsets that are significant in the dataset. In frequent itemset mining, we are generally interested in itemsets that exceed a certain support threshold, ignoring those that appear too infrequently to be meaningful.

In this tutorial, we use a support threshold of **0.25%**, meaning that an itemset must appear in at least 0.25% of all transactions to be considered frequent.

```python
support = 0.0025
```

---

### Frequent Itemset Mining Algorithms

There are two primary algorithms used for frequent itemset mining, **Apriori** and **FP-Growth**. Both aim to find frequent itemsets, but they differ significantly in terms of performance and approach.

#### Apriori Algorithm

The **Apriori algorithm** is one of the earliest algorithms developed for frequent itemset mining. It follows a **bottom-up** approach, generating candidate itemsets of increasing size (1-itemsets, 2-itemsets, etc.), and eliminates those that do not meet the minimum support threshold \citep{agrawal1994}. The key assumption behind Apriori is that all subsets of a frequent itemset must also be frequent. This reduces the search space by pruning itemsets early in the process.

Apriori is slow on large datasets like the one used in this tutorial. It requires scanning the dataset multiple times to generate candidate itemsets, which leads to high computational overhead, especially for large datasets.

#### FP-Growth Algorithm

The **FP-Growth (Frequent Pattern Growth)** algorithm improves on Apriori by reducing the number of dataset scans and using a more compact data structure called the **FP-Tree**. Instead of generating candidate itemsets explicitly, FP-Growth compresses the dataset into an FP-Tree, where frequent itemsets can be mined directly \citep{han2000}.

- **FP-Tree**. The FP-Tree is a compressed representation of the dataset, where each node represents an item and its occurrence count. Common prefixes of transactions are shared, reducing the size of the tree and eliminating the need to generate and test all candidate itemsets.

- **Efficiency**. FP-Growth is generally more efficient than Apriori, especially for large datasets, because it avoids generating a large number of candidate itemsets and only requires two scans of the dataset.

Given the size of the dataset in this tutorial, we will use the **FP-Growth** algorithm for frequent itemset mining.

#### FP-Growth Function (`fpgrowth`)

The FP-Growth function of `mlxtend` extracts the frequent itemsets from our transaction matrix. We call `fpgrowth` with the minimum support threshold we defined earlier.

```python
from mlxtend.frequent_patterns import fpgrowth

# Find frequent itemsets using the FP-Growth algorithm
frequent_itemsets = fpgrowth(
    df=transactions,
    min_support=support_threshold,
    use_colnames=True
)
```

We can visualize the most common itemsets with more than just one product.

```python
# Filter itemsets to include only those with more than one item
frequent_itemsets_filtered = frequent_itemsets [
    frequent_itemsets['itemsets'].apply(
        lambda x: len(x) > 1
    )
]

# Sort the itemsets by support
frequent_itemsets_filtered = frequent_itemsets_filtered\
    .sort_values(
        by="support",
        ascending=False
    )

# Display the filtered frequent itemsets
frequent_itemsets_filtered[10:]
```

|   support | itemsets                                     |
|----------:|:---------------------------------------------|
|  0.011888 | (Organic Strawberries, Organic Baby Spinach) |
|  0.010467 | (Banana, Organic Hass Avocado)               |
|  0.010457 | (Organic Hass Avocado, Organic Baby Spinach) |
|  0.010326 | (Banana, Organic Fuji Apple)                 |
|  0.010115 | (Organic Strawberries, Organic Raspberries)  |
|  0.002519 | (Limes, Organic Whole Milk)                  |
|  0.002509 | (Broccoli Crown, Organic Avocado)            |
|  0.002509 | (Organic Whole Milk, Strawberries)           |
|  0.002509 | (Organic Red Onion, Organic Zucchini)        |
|  0.002509 | (Organic Garlic, Yellow Onions)              |

The frequent itemsets we obtain represent combinations of products that frequently occur together in transactions. The support values provide insight into how often these itemsets appear relative to the total number of transactions.

For example, if an itemset like `(Bananas, Organic Hass Avocado)` appears with a support value of `0.01`, it means that this combination is present in 1% of all transactions.

#### Support Visualization

We visualize the top frequent itemsets and the association rules using **matplotlib** and **seaborn**.

```python 
import matplotlib.pyplot as plt
import seaborn as sns

# Take the top 20 frequent itemsets for plotting
top_itemsets = frequent_itemsets_filtered.head(20)

# Create a new column to represent the itemsets as strings
top_itemsets['itemsets_str'] = top_itemsets['itemsets']\
	.apply(lambda x: ', '.join(list(x)))

# Set up the figure and axis
fig, ax = plt.subplots(figsize=(10, 6))

# Create the barplot
sns.barplot(x='support', y='itemsets_str', data=top_itemsets, ax=ax)

# Add titles and labels
ax.set_title('Top 10 Frequent Itemsets by Support')
ax.set_xlabel('Support')
ax.set_ylabel('Itemsets')

# Add a red vertical line indicating the support threshold
plt.axvline(x=support, color='red', linestyle='--')

# Set grid behind the bars
ax.set_axisbelow(True)
ax.grid(True)

# Display the plot
plt.tight_layout()
plt.show()
```

![The 20 most frequent itemsets by support](/images/datascience/frequent_itemsets/top_10_itemsets_by_support-light.png){: dark="/images/datascience/frequent_itemsets/top_10_itemsets_by_support.png" }

## Association Rules Generation

### Basics of Association Rules

An association rule expresses an implication between two sets of items. After identifying frequent itemsets, the next step is to derive **association rules** from these itemsets. A rule is typically written in the form

$$
X⇒Y
$$

This means, "if X occurs in a transaction, then Y is likely to occur as well." Here, $X$ and $Y$ are itemsets, where $X$ is referred to as the **antecedent** and $Y$ is referred to as the **consequent**.

For example, an association rule might be

$$
\text{Bananas} \Rightarrow \text{Organic Hass Avocado}
$$

This implies that customers who buy Bananas are also likely to buy Organic Hass Avocados.

Association rules are used in a variety of applications, including market basket analysis, recommendation systems, and fraud detection.

### Metrics for Evaluating Association Rules

These metrics quantify the strength of the relationships between itemsets and ensure that the rules we generate are both meaningful and actionable.

#### Confidence

**Confidence** measures the likelihood that the consequent $Y$ occurs given that the antecedent $X$ has occurred. It is calculated as

$$
\text{Confidence}(X \Rightarrow Y) = \frac{\text{Support}(X \cup Y)}{\text{Support}(X)}
$$

Confidence indicates how reliable a rule is. For example, a confidence of 0.8 (or 80%) for the rule $X \Rightarrow Y$ means that 80% of the transactions that contain $X$ also contain $Y$.

#### Lift

**Lift** measures how much more likely the consequent $Y$ is to occur when the antecedent $X$ occurs, compared to the occurrence of $Y$ in general. Lift is calculated as follows \citep{brin1997}.

$$
\text{Lift}(X \Rightarrow Y) = \frac{\text{Confidence}(X \Rightarrow Y)}{\text{Support}(Y)}
$$

A lift value greater than 1 indicates a positive association between $X$ and $Y$, meaning that $Y$ is more likely to occur when $X$ occurs. A lift value less than 1 indicates a negative association, and a value of 1 means there is no association.

<!-- words-ok: leverage -->
#### Leverage

<!-- words-ok: leverage -->
**Leverage** quantifies the difference between the actual frequency of $X \cup Y$ occurring together and the expected frequency if $X$ and $Y$ were independent \citep{piatetsky1991}. It is calculated as follows.

$$
\text{Leverage}(X \Rightarrow Y) = \text{Support}(X \cup Y) - (\text{Support}(X) \times \text{Support}(Y))
$$

<!-- words-ok: leverage -->
Leverage values range from -0.25 to 0.25. A positive leverage indicates a positive association, a negative leverage a negative association, and 0 means $X$ and $Y$ are independent.

#### Conviction

**Conviction** compares the frequency of $X$ occurring without $Y$ to the frequency of $X$ occurring with $Y$. It is calculated as follows \citep{brin1997}.

$$
\text{Conviction}(X \Rightarrow Y) = \frac{1 - \text{Support}(Y)}{1 - \text{Confidence}(X \Rightarrow Y)}
$$

Conviction is useful for identifying non-trivial rules that have a high confidence but may not necessarily be meaningful.

---

### Generating Association Rules

The association rules function of `mlxtend` derives the rules from the frequent itemsets. `association_rules` extracts rules based on a given metric, such as confidence, and a threshold for that metric.

#### Confidence Threshold

We keep only rules with a confidence of at least 30%. In this example, we generate association rules using **confidence** as the metric, with a minimum threshold of 0.3 (30%).

```python
from mlxtend.frequent_patterns import association_rules

# Generate association rules with a minimum confidence threshold
association_rules = association_rules(
    df=frequent_itemsets,
    metric="confidence",
    min_threshold=0.3
)
association_rules.head()
```

<!-- words-ok: leverage -->
| antecedents                                  | consequents              |   antecedent support |   consequent support |   support |   confidence |    lift |   leverage |   conviction |   zhangs_metric |
|:---------------------------------------------|:-------------------------|---------------------:|---------------------:|----------:|-------------:|--------:|-----------:|-------------:|----------------:|
| (Organic Hass Avocado, Organic Baby Spinach) | (Bag of Organic Bananas) |             0.010457 |             0.119555 |  0.003566 |     0.341040 | 2.85259 |   0.002316 |      1.33611 |        0.656305 |
| (Organic Strawberries, Organic Hass Avocado) | (Bag of Organic Bananas) |             0.012311 |             0.119555 |  0.004292 |     0.348609 | 2.91589 |   0.002820 |      1.35164 |        0.665242 |
| (Organic Hass Avocado, Organic Raspberries)  | (Bag of Organic Bananas) |             0.007798 |             0.119555 |  0.003677 |     0.471576 | 3.94444 |   0.002745 |      1.66617 |        0.752345 |
| (Organic Strawberries, Organic Raspberries)  | (Bag of Organic Bananas) |             0.010115 |             0.119555 |  0.003425 |     0.338645 | 2.83256 |   0.002216 |      1.33128 |        0.653573 |
| (Organic Avocado)                            | (Banana)                 |             0.054191 |             0.148690 |  0.016593 |     0.306191 | 2.05925 |   0.008535 |      1.22701 |        0.543859 |

#### Columns of the Rules Table

Each row of the output generated by the `association_rules` function is one rule, and each column is one of the following values.

| Value | Column | Meaning |
|:------|:-------|:--------|
| Antecedents | `antecedents` | The itemset on the left-hand side of the rule (e.g., Bananas). |
| Consequents | `consequents` | The itemset on the right-hand side of the rule (e.g., Organic Hass Avocado). |
| Antecedent support | `antecedent support` | The support for the antecedent itemset (e.g., the proportion of transactions containing Bananas). |
| Consequent support | `consequent support` | The support for the consequent itemset (e.g., the proportion of transactions containing Organic Hass Avocados). |
| Support | `support` | The support for the entire rule (the proportion of transactions that contain both the antecedent and consequent). |
| Confidence | `confidence` | The likelihood that the consequent occurs given the antecedent. |
| Lift | `lift` | The ratio of the observed confidence to the expected confidence if the items were independent. | <!-- words-ok: leverage -->
| Leverage | `leverage` | The difference between the observed support and the expected support if the antecedent and consequent were independent. |
| Conviction | `conviction` | A measure of how often the rule would be correct. |

<!-- words-ok: leverage -->
The metrics **antecedent support**, **consequent support**, **support**, **confidence**, **lift**, **leverage**, **conviction**, and **Zhang's metric** (`zhangs_metric`) help us evaluate the strength and usefulness of each rule. Now let's interpret the association rules using the provided data.

---

##### Rule 1, Avocado and Spinach to Bananas

$$
\{\text{Organic Hass Avocado}, \text{Organic Baby Spinach}\} \Rightarrow \{\text{Bag of Organic Bananas}\}
$$

This rule is **moderately strong**, with a positive association between the itemsets.

| Metric | Value | Reading |
|:-------|------:|:--------|
| Support | 0.003566 | This rule applies to about 0.36% of all transactions. |
| Confidence | 0.341040 | Around 34.1% of the transactions that include both *Organic Hass Avocado* and *Organic Baby Spinach* also include a *Bag of Organic Bananas*. This indicates a **moderately strong** rule, meaning when customers buy both Organic Hass Avocado and Organic Baby Spinach, there is a reasonable chance they will also purchase Bag of Organic Bananas. |
| Lift | 2.85259 | A lift value **greater than 1** (here, approximately 2.85) indicates a **positive association** between the itemsets. Specifically, customers are nearly **2.85 times** more likely to buy a *Bag of Organic Bananas* when they have already bought *Organic Hass Avocado* and *Organic Baby Spinach*, compared to the general likelihood of purchasing a *Bag of Organic Bananas*. | <!-- words-ok: leverage -->
| Leverage | 0.002316 | Leverage quantifies the difference between the **observed** and **expected** frequency of the rule. A positive leverage value indicates that the rule occurs more often than would be expected by random chance. |
| Conviction | 1.33611 | Conviction compares how often the rule would be incorrect if it were randomly generated. A conviction value greater than 1 (here, 1.34) indicates that the rule is useful, and when the antecedents are present, the consequent is more likely to appear. |

---

##### Rule 3, Avocado and Raspberries to Bananas

$$
\{\text{Organic Hass Avocado}, \text{Organic Raspberries}\} \Rightarrow \{\text{Bag of Organic Bananas}\}
$$

This rule is the **strongest** in terms of reliability, with the highest confidence and lift of the five.

| Metric | Value | Reading |
|:-------|------:|:--------|
| Support | 0.003677 | This rule applies to about 0.37% of all transactions, which is similar to Rule 1 here. |
| Confidence | 0.471576 | This rule has a much higher confidence at 47.16%, meaning that nearly half of the transactions that contain both *Organic Hass Avocado* and *Organic Raspberries* also include a *Bag of Organic Bananas*. This makes it the **strongest** rule in terms of reliability. |
| Lift | 3.94444 | The lift value of 3.94 is **significantly higher** than the other rules, indicating a **very strong positive association**. Customers are almost **4 times** more likely to buy a *Bag of Organic Bananas* when they buy both *Organic Hass Avocado* and *Organic Raspberries* compared to the general likelihood of buying Bananas. | <!-- words-ok: leverage -->
| Leverage | 0.002745 | Leverage quantifies the difference between the **observed** and **expected** frequency of the rule. A relatively high leverage value suggests that this rule improves prediction power beyond random association. |
| Conviction | 1.66617 | Conviction compares how often the rule would be incorrect if it were randomly generated. The conviction of 1.67 indicates a strong relationship, reinforcing the idea that the presence of Organic Hass Avocado and Organic Raspberries increases the likelihood of a purchase of Bag of Organic Bananas. |

### Overall Interpretation

The association rules show a variety of strong relationships between organic produce and bananas. The most compelling rule is $\{\text{Organic Hass Avocado}, \text{Organic Raspberries}\} \Rightarrow \{\text{Bag of Organic Bananas}\}$, with a high confidence (47.16%) and lift (3.94), suggesting a very strong association between these items.

The other rules also demonstrate meaningful relationships, particularly between combinations of organic fruits and Bag of Organic Bananas, though their confidence and lift values are slightly lower. The single antecedent rule $\{\text{Organic Avocado}\} \Rightarrow \{\text{Banana}\}$, is notable for its broader coverage, though its association is weaker than the multi-item rules.

In practice, these insights could be used to promote bundles or discounts involving Organic Hass Avocados, Organic Raspberries, and Bag of Organic Bananas, targeting customers likely to purchase these items together.

### Bundling Strategy

The marketing team could create **promotional bundles** featuring **Organic Hass Avocado**, **Organic Raspberries**, and **Bag of Organic Bananas**, given the strong association observed between these items. Here is one such bundle.

- **Action**. Offer a **discounted bundle** where customers purchasing Organic Hass Avocado and Organic Raspberries receive a Bag of Organic Bananas at a reduced price.
    
- **Rationale**. Rule 1, has a confidence of 47.16% and a lift of 3.94, indicating that customers who buy Organic Hass Avocados and Organic Raspberries are almost 4 times more likely to purchase Bananas than the average customer. By promoting these items together, the marketing team can increase sales of all three products and further strengthen the customer's perception of value.
    
This strategy can drive higher sales and improve customer satisfaction by offering value through targeted promotions based on actual purchasing behavior.

```bibtex
@inproceedings{agrawal1993,
  author = {Agrawal, Rakesh and Imieli{\'n}ski, Tomasz and Swami, Arun},
  title = {Mining Association Rules between Sets of Items in Large Databases},
  booktitle = {Proceedings of the 1993 ACM SIGMOD International Conference on Management of Data},
  pages = {207--216}, year = {1993}, doi = {10.1145/170035.170072}
}
@inproceedings{agrawal1994,
  author = {Agrawal, Rakesh and Srikant, Ramakrishnan},
  title = {Fast Algorithms for Mining Association Rules},
  booktitle = {Proceedings of the 20th International Conference on Very Large Data Bases},
  pages = {487--499}, year = {1994}
}
@inproceedings{han2000,
  author = {Han, Jiawei and Pei, Jian and Yin, Yiwen},
  title = {Mining Frequent Patterns without Candidate Generation},
  booktitle = {Proceedings of the 2000 ACM SIGMOD International Conference on Management of Data},
  pages = {1--12}, year = {2000}, doi = {10.1145/342009.335372}
}
@inproceedings{brin1997,
  author = {Brin, Sergey and Motwani, Rajeev and Ullman, Jeffrey D. and Tsur, Shalom},
  title = {Dynamic Itemset Counting and Implication Rules for Market Basket Data},
  booktitle = {Proceedings of the 1997 ACM SIGMOD International Conference on Management of Data},
  pages = {255--264}, year = {1997}, doi = {10.1145/253260.253325}
}
@incollection{piatetsky1991,
  author = {Piatetsky-Shapiro, Gregory},
  title = {Discovery, Analysis, and Presentation of Strong Rules},
  booktitle = {Knowledge Discovery in Databases},
  publisher = {AAAI Press}, pages = {229--248}, year = {1991}
}
@article{raschka2018,
  author = {Raschka, Sebastian},
  title = {MLxtend: Providing Machine Learning and Data Science Utilities and Extensions to Python's Scientific Computing Stack},
  journal = {Journal of Open Source Software},
  volume = {3}, number = {24}, pages = {638}, year = {2018}, doi = {10.21105/joss.00638}
}
@misc{instacart,
  author = {{Instacart}},
  title = {Instacart Market Basket Analysis},
  howpublished = {Kaggle competition},
  year = {2017},
  url = {https://www.kaggle.com/competitions/instacart-market-basket-analysis}
}
```
