/**
 * Welcome to Cloudflare Workers! This is your first worker.
 *
 * - Run `npm run dev` in your terminal to start a development server
 * - Open a browser tab at http://localhost:8787/ to see your worker in action
 * - Run `npm run deploy` to publish your worker
 *
 * Bind resources to your worker in `wrangler.jsonc`. After adding bindings, a type definition for the
 * `Env` object can be regenerated with `npm run cf-typegen`.
 *
 * Learn more at https://developers.cloudflare.com/workers/
 */

import { S3Client, PutObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';

import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
// import { createRemoteJWKSet, jwtVerify } from 'jose';

import { verifyFirebaseIdToken } from './firebase-auth';

interface Env {
	R2_ACCOUNT_ID: string;
	R2_BUCKET_NAME: string;
	R2_ACCESS_KEY_ID: string;
	R2_SECRET_ACCESS_KEY: string;

	FIREBASE_PROJECT_ID: string;
	ALLOWED_ORIGIN: string;
	PUBLIC_IMAGE_BASE_URL: string;
}

interface AuthenticatedUser {
	uid: string;
	token: string;
}

const MAX_FILE_SIZE = 5 * 1024 * 1024;
const UPLOAD_URL_EXPIRY = 300; // 5 minutes

// const firebaseJwks = createRemoteJWKSet(
// 	new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'),
// );

function createS3Client(env: Env): S3Client {
	return new S3Client({
		region: 'auto',
		endpoint: `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
		credentials: {
			accessKeyId: env.R2_ACCESS_KEY_ID,
			secretAccessKey: env.R2_SECRET_ACCESS_KEY,
		},
	});
}

function json(data: unknown, status = 200): Response {
	return Response.json(data, {
		status,
		headers: {
			'Cache-Control': 'no-store',
		},
	});
}

function corsHeaders(origin: string) {
	return {
		'Access-Control-Allow-Origin': origin,
		'Access-Control-Allow-Methods': 'POST, DELETE, OPTIONS',
		'Access-Control-Allow-Headers': 'Authorization, Content-Type',
		'Access-Control-Max-Age': '86400',
		Vary: 'Origin',
	};
}

// async function authenticate(request: Request, env: Env): Promise<AuthenticatedUser> {
// 	const authorization = request.headers.get('Authorization');

// 	if (!authorization?.startsWith('Bearer ')) {
// 		throw new Error('unauthenticated');
// 	}

// 	const token = authorization.slice(7);

// 	const { payload } = await jwtVerify(token, firebaseJwks, {
// 		issuer: `https://securetoken.google.com/${env.FIREBASE_PROJECT_ID}`,
// 		audience: env.FIREBASE_PROJECT_ID,
// 	});

// 	if (typeof payload.sub !== 'string' || !payload.sub || typeof payload.exp !== 'number') {
// 		throw new Error('unauthenticated');
// 	}

// 	const uid = payload.sub;

// 	// Check that the Firebase user is active.
// 	const profileUrl =
// 		`https://firestore.googleapis.com/v1/projects/` + `${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/users/${uid}`;

// 	const profileResponse = await fetch(profileUrl, {
// 		headers: {
// 			Authorization: `Bearer ${token}`,
// 		},
// 	});

// 	if (!profileResponse.ok) {
// 		throw new Error('permission-denied');
// 	}

// 	const profile = await profileResponse.json<{
// 		fields?: {
// 			isActive?: {
// 				booleanValue?: boolean;
// 			};
// 		};
// 	}>();

// 	if (profile.fields?.isActive?.booleanValue !== true) {
// 		throw new Error('permission-denied');
// 	}

// 	return { uid, token };
// }

function validateProductId(productId: string): boolean {
	return productId.length > 0 && productId.length <= 150 && /^[a-zA-Z0-9_-]+$/.test(productId);
}

function getPublicImageUrl(env: Env, path: string): string {
	const baseUrl = env.R2_PUBLIC_IMAGE_BASE_URL.replace(/\/+$/, '');

	const encodedPath = path.split('/').map(encodeURIComponent).join('/');

	return `${baseUrl}/${encodedPath}`;
}

/**
 * POST /images/upload-url
 *
 * Returns a temporary presigned URL.
 * The browser uploads the image directly to R2.
 */
async function createUploadUrl(request: Request, env: Env, user: AuthenticatedUser): Promise<Response> {
	const body = await request.json<{
		path: string;
		contentType?: string;
		// size?: number;
	}>();

	const { path, contentType } = body;


	// This service accepts compressed WebP images only.
	if (contentType !== 'image/webp') {
		return json({ error: 'unsupported-image-type' }, 400);
	}

	// IMPORTANT:
	// Verify that this product belongs to the authenticated user
	// or to a business/tenant the user is authorized to access.
	//
	// Implement this check using your actual products document schema.
	// Do not assume that knowing a productId grants access to it.

	// const fileName = `${path}.webp`;

	// const fullpath = `product-images/${path}`;

	const s3 = createS3Client(env);

	const command = new PutObjectCommand({
		Bucket: env.R2_BUCKET_NAME,
		Key: path,
		ContentType: 'image/webp',
		CacheControl: 'public, max-age=31536000, immutable',
	});

	const uploadUrl = await getSignedUrl(s3, command, {
		expiresIn: UPLOAD_URL_EXPIRY,
	});

	return json({
		uploadUrl,
		path: path,
		url: getPublicImageUrl(env, path),
		expiresIn: UPLOAD_URL_EXPIRY,
	});
}

/**
 * DELETE /images/delete
 *
 * Deletes an image from R2.
 */
async function deleteImage(request: Request, env: Env, user: AuthenticatedUser): Promise<Response> {
	const body = await request.json<{
		path?: string;
	}>();

	const path = body.path;
	console.log('path :>> ', path);

	if (
		typeof path !== 'string' ||
		path.length > 1024 ||
		!path.startsWith(`product-images/${user.uid}/`) ||
		path.includes('..') ||
		path.includes('\\') ||
		!/^product-images\/[^/]+\/[^/]+\/[^/]+\.webp$/.test(path)
	) {
		return json({ error: 'invalid-image-path' }, 400);
	}

	// Also verify that the user is authorized to delete this image
	// for the corresponding product in your actual data model.

	const s3 = createS3Client(env);

	await s3.send(
		new DeleteObjectCommand({
			Bucket: env.R2_BUCKET_NAME,
			Key: path,
		}),
	);

	return json({ success: true });
}

export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		const origin = request.headers.get('Origin');

		// disable for now
		// if (!origin || origin !== env.ALLOWED_ORIGIN) {
		//   return json({ error: "origin-not-allowed" }, 403);
		// }

		const headers = corsHeaders(origin);

		if (request.method === 'OPTIONS') {
			return new Response(null, {
				status: 204,
				headers,
			});
		}

		try {
			//   const user = await authenticate(request, env);
			const authorization: string = request.headers.get('Authorization') || '';
			console.log('authorization :>> ', authorization);
			const idToken = authorization.slice(7).trim();
			const user = await verifyFirebaseIdToken(env, idToken);
			console.log('user :>> ', user);
			const url = new URL(request.url);

			let response: Response;

			if (url.pathname === '/images/upload-url' && request.method === 'POST') {
				response = await createUploadUrl(request, env, user);
			} else if (url.pathname === '/images/delete' && request.method === 'DELETE') {
				response = await deleteImage(request, env, user);
			} else {
				response = json({ error: 'not-found' }, 404);
			}

			const responseHeaders = new Headers(response.headers);

			for (const [key, value] of Object.entries(headers)) {
				responseHeaders.set(key, value);
			}

			return new Response(response.body, {
				status: response.status,
				headers: responseHeaders,
			});
		} catch (error) {
			console.error(error);
			const message = error instanceof Error ? error.message : 'internal-error';

			const status = message === 'unauthenticated' ? 401 : message === 'permission-denied' ? 403 : 500;

			return new Response(
				JSON.stringify({
					error: status === 500 ? 'internal-error' : message,
				}),
				{
					status,
					headers: {
						...headers,
						'Content-Type': 'application/json',
						'Cache-Control': 'no-store',
					},
				},
			);
		}
	},
} satisfies ExportedHandler<Env>;
