import { asyncHandler } from "../../shared/utils/asyncHandler.js";
import { listEmployees as list, updateEmployee as update } from "./employees.service.js";
import Employee from "./employees.model.js";
import User from "../users/users.model.js";
import { HttpError } from "../../shared/errors/AppError.js";

export const listEmployees = asyncHandler(async (request, response) => response.json(await list(request.query)));
export const updateEmployee = asyncHandler(async (request, response) => response.json({ data: await update(request.user, request.params.id, request.body) }));
export const getEmployeeProfilePhoto = (storage, { EmployeeModel = Employee, UserModel = User } = {}) => asyncHandler(async (request, response) => {
  const employee = await EmployeeModel.findById(request.params.id).select("userId").lean();
  if (!employee) throw new HttpError(404, "EMPLOYEE_NOT_FOUND", "Employee record not found.");
  const user = employee.userId ? await UserModel.findById(employee.userId).select("profilePhotoStorageKey").lean() : null;
  if (!user?.profilePhotoStorageKey) throw new HttpError(404, "PROFILE_PHOTO_NOT_FOUND", "This employee has not uploaded a profile photo.");
  let image;
  try { image = await storage.get(user.profilePhotoStorageKey); }
  catch (error) {
    if (error?.code === "PHOTO_NOT_FOUND") throw new HttpError(404, "PROFILE_PHOTO_NOT_FOUND", "The stored employee profile photo is unavailable.");
    throw new HttpError(503, "PROFILE_PHOTO_UNAVAILABLE", "The employee profile photo is temporarily unavailable.");
  }
  response.set({ "Content-Type": "image/webp", "Content-Length": String(image.length), "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Disposition": "inline; filename=employee-profile.webp" }).send(image);
});
