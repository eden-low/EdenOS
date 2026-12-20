import { BookOpen, Cat, Gem, Laptop, Shirt, Trophy, Waves } from 'lucide-react'
import { useState } from 'react'
import { Button } from '../components/ui/button'
import { aboutContent } from './aboutContent'
import { wardrobeContent } from './aboutWardrobeContent'
import iden from './assets/eden-about-hero.webp'
import './edenRoom.css'

const objects = {
  laptop: { label: 'Laptop', icon: Laptop, title: 'Building Eden OS', text: 'A little system for money, movement and the things worth remembering.', link: { label: '阅读开发故事', id: aboutContent.story.id } },
  notebook: { label: 'Notebook', icon: BookOpen, title: 'The notebook', text: 'A place for ideas and small details worth keeping.', link: { label: '认识 Eden', id: aboutContent.who.id } },
  goggles: { label: 'Swim goggles', icon: Waves, title: 'By the pool', text: 'Swimming makes room for a quieter rhythm.', link: { label: '查看兴趣', id: aboutContent.interests.id } },
  wardrobe: { label: 'Wardrobe', icon: Shirt, title: 'Little Eden’s wardrobe', text: 'The original 13 outfits are ready to explore.', link: { label: wardrobeContent.navLabel, id: wardrobeContent.id } },
  cat: { label: 'Black cat', icon: Cat, title: 'A quiet companion', text: 'The cat gives a sleepy purr from its spot.' },
  shelf: { label: 'Display shelf', icon: Trophy, title: 'On the shelf', text: 'Small reminders of favourite interests and things learned.', link: { label: '浏览兴趣', id: aboutContent.interests.id } },
}

export function EdenRoom() {
  const [selected, setSelected] = useState<keyof typeof objects>('laptop')
  const [showIden, setShowIden] = useState(false)
  const detail = objects[selected]

  return <section className="eden-room" aria-labelledby="eden-room-objects">
    <h2 id="eden-room-objects" lang="en">Around the room</h2>
    <div className="eden-room-layout">
      <div className="eden-room-objects" role="group" aria-labelledby="eden-room-objects" lang="en">
        {(Object.entries(objects) as [keyof typeof objects, (typeof objects)[keyof typeof objects]][]).map(([key, { label, icon: Icon }]) =>
          <Button key={key} type="button" variant="secondary" aria-pressed={selected === key} onClick={() => setSelected(key)}>
            <Icon size={19} aria-hidden="true" />{label}
          </Button>
        )}
      </div>
      <div className="eden-room-detail">
        <div role="status" aria-atomic="true" lang="en">
          <h3>{detail.title}</h3>
          <p>{detail.text}</p>
        </div>
        {'link' in detail && <a href={`#${detail.link.id}`}>{detail.link.label}</a>}
      </div>
    </div>
    <div className="eden-room-iden" lang="en">
      <Gem aria-hidden="true" size={22} />
      <div><h3>Iden</h3><p>Keep the room quiet, or invite your little companion over.</p></div>
      {showIden && <img src={iden} alt="Iden" width="42" height="84" />}
      <Button type="button" variant="secondary" role="switch" aria-label="Iden" aria-checked={showIden} onClick={() => setShowIden(!showIden)}>
        {showIden ? 'On' : 'Off'}
      </Button>
    </div>
  </section>
}
