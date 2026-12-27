export const totalOf = (items) => items.reduce((sum, { price, quantity }) => sum + price * quantity, 0);
