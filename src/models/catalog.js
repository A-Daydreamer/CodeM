'use strict';

/**
 * 商品目录（内存数据层）。
 * 替代品候选范围约束：同品类、在售商品（技术方案 3.3）。
 */

class Product {
  constructor({ id, name, category, price, onSale = true }) {
    if (!id || !name || !category) {
      throw new Error('product id/name/category required');
    }
    if (typeof price !== 'number' || !Number.isFinite(price) || price < 0) {
      throw new Error(`product ${id} invalid price: ${price}`);
    }
    this.id = id;
    this.name = name;
    this.category = category;
    this.price = price;
    this.onSale = Boolean(onSale);
  }
}

const DEFAULT_CATALOG = [
  new Product({ id: 'P1001', name: '有机生菜 300g', category: 'vegetable', price: 6.5 }),
  new Product({ id: 'P1002', name: '奶油生菜 300g', category: 'vegetable', price: 5.0 }),
  new Product({ id: 'P1003', name: '罗马生菜 300g', category: 'vegetable', price: 7.0, onSale: false }),
  new Product({ id: 'P2001', name: '挪威三文鱼 250g', category: 'seafood', price: 39.9 }),
  new Product({ id: 'P2002', name: '法罗群岛三文鱼 250g', category: 'seafood', price: 49.9 }),
  new Product({ id: 'P3001', name: '鸡蛋 10 枚', category: 'egg', price: 9.9 }),
];

class Catalog {
  constructor(products = DEFAULT_CATALOG) {
    this._products = new Map(products.map((p) => [p.id, p]));
  }

  get(id) {
    return this._products.get(id) || null;
  }

  list() {
    return [...this._products.values()];
  }

  /** 替代品候选：同品类在售商品，排除原商品自身 */
  substituteCandidates(productId) {
    const origin = this.get(productId);
    if (!origin) return [];
    return this.list().filter(
      (p) => p.id !== origin.id && p.category === origin.category && p.onSale
    );
  }

  isEligibleSubstitute(originProductId, substituteProductId) {
    return this.substituteCandidates(originProductId).some(
      (p) => p.id === substituteProductId
    );
  }
}

module.exports = { Product, Catalog, DEFAULT_CATALOG };
