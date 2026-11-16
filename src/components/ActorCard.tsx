import { Link } from 'react-router-dom';
import { Icon } from './Icon';
import { imageUrl } from '../services/api';

export type ActorCardPerson = {
  id?: number | null;
  name: string;
  character?: string | null;
  profile_path?: string | null;
};

export function ActorCard({ person }: { person: ActorCardPerson }) {
  const photo = <span className="title-cast-photo"><Icon name="user" aria-hidden="true" />{person.profile_path && <img loading="lazy" decoding="async" src={imageUrl(person.profile_path, 'w185')} alt="" onError={event => { event.currentTarget.hidden = true; }} />}</span>;
  const content = <>{photo}<strong>{person.name}</strong>{person.character && <small>{person.character}</small>}</>;
  return person.id ? <Link className="title-cast-card" to={`/person/${person.id}`} aria-label={`${person.name}${person.character ? ` — ${person.character}` : ''}`}>{content}</Link> : <div className="title-cast-card" aria-label={person.name}>{content}</div>;
}
