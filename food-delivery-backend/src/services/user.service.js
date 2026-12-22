import { ApiError } from "../utils/ApiError.js";
import * as userModel from "../models/user.model.js";
import * as adminModel from "../models/admin.model.js";

/*
 * Each account type has its own model (and table). This map lets shared logic
 * (auth.service, profile functions) pick the right model from the role.
 * Adding riders later = add a rider.model.js and one entry here.
 */
const ACCOUNT_MODELS = {
  CUSTOMER: {
    create: userModel.createCustomer,
    findWithPasswordByEmail: userModel.findCustomerWithPasswordByEmail,
    findByEmail: userModel.findCustomerByEmail,
    findById: userModel.findCustomerById,
    updateName: userModel.updateCustomerName,
    updatePasswordHash: userModel.updateCustomerPasswordHash,
    isUniqueViolation: userModel.isUniqueViolation,
  },
  ADMIN: {
    create: adminModel.createAdmin,
    findWithPasswordByEmail: adminModel.findAdminWithPasswordByEmail,
    findByEmail: adminModel.findAdminByEmail,
    findById: adminModel.findAdminById,
    updateName: adminModel.updateAdminName,
    updatePasswordHash: adminModel.updateAdminPasswordHash,
    isUniqueViolation: adminModel.isUniqueViolation,
  },
};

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
