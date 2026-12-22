import { ApiError } from "../utils/ApiError.js";
import * as userModel from "../models/user.model.js";
import * as adminModel from "../models/admin.model.js";
import * as restaurantModel from "../models/restaurant.model.js";
import * as deliveryBoyModel from "../models/delivery-boy.model.js";

/*
 * Each account type has its own model (and table). This map lets shared logic
 * (auth.service, profile functions) pick the right model from the role.
 * checksActive: the table has an isActive column; login and refresh reject inactive accounts.
 */
const ACCOUNT_MODELS = {
  CUSTOMER: {
    checksActive: false,
    create: userModel.createCustomer,
    findWithPasswordByEmail: userModel.findCustomerWithPasswordByEmail,
    findByEmail: userModel.findCustomerByEmail,
    findById: userModel.findCustomerById,
    updateName: userModel.updateCustomerName,
    updatePasswordHash: userModel.updateCustomerPasswordHash,
    isUniqueViolation: userModel.isUniqueViolation,
  },
  ADMIN: {
    checksActive: false,
    create: adminModel.createAdmin,
    findWithPasswordByEmail: adminModel.findAdminWithPasswordByEmail,
    findByEmail: adminModel.findAdminByEmail,
    findById: adminModel.findAdminById,
    updateName: adminModel.updateAdminName,
    updatePasswordHash: adminModel.updateAdminPasswordHash,
    isUniqueViolation: adminModel.isUniqueViolation,
  },
  RESTAURANT: {
    checksActive: true,
    create: restaurantModel.createRestaurant,
    findWithPasswordByEmail: restaurantModel.findRestaurantWithPasswordByEmail,
    findByEmail: restaurantModel.findRestaurantByEmail,
    findById: restaurantModel.findRestaurantById,
    updateName: restaurantModel.updateRestaurantName,
    updatePasswordHash: restaurantModel.updateRestaurantPasswordHash,
    isUniqueViolation: restaurantModel.isUniqueViolation,
  },
  RIDER: {
    checksActive: true,
    create: deliveryBoyModel.createDeliveryBoy,
    findWithPasswordByEmail: deliveryBoyModel.findDeliveryBoyWithPasswordByEmail,
    findByEmail: deliveryBoyModel.findDeliveryBoyByEmail,
    findById: deliveryBoyModel.findDeliveryBoyById,
    updateName: deliveryBoyModel.updateDeliveryBoyName,
    updatePasswordHash: deliveryBoyModel.updateDeliveryBoyPasswordHash,
    isUniqueViolation: deliveryBoyModel.isUniqueViolation,
  },
};

/** True when the role's table has isActive and this account has it set to false. */
export function isAccountDisabled(role, account) {
  return accountModel(role).checksActive && account.isActive !== true;
}

export function accountModel(role) {
  const model = ACCOUNT_MODELS[role];
  if (!model) throw new Error(`No account model for role "${role}"`);
  return model;
}

/** Tables have no role column; add it to what clients receive. */
export function withRole(account, role) {
  return { ...account, role };
}

export async function getProfile(role, id) {
  const account = await accountModel(role).findById(id);
  if (!account) throw ApiError.notFound("Account not found");
  return withRole(account, role);
}

export async function updateName(role, id, name) {
  try {
    return withRole(await accountModel(role).updateName(id, name), role);
  } catch (err) {
    if (err?.code === "P2025") throw ApiError.notFound("Account not found");
    throw err;
  }
}

export async function listCustomers({ page, limit }) {
  const { customers, total } = await userModel.listCustomers({
    skip: (page - 1) * limit,
    take: limit,
  });
  return {
    users: customers.map((customer) => withRole(customer, "CUSTOMER")),
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  };
}
